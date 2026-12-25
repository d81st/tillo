import { z } from 'zod';
import { assertPerm, assertShiftNotClosed, audit, type AuthUser, changed, config, type Db, earnPoints, HttpError, moneyBack, num, pool, queueDebtPaymentVoid, queueRefund, redeemPoints, requireOpenShift, resolveCustomer, restoreVisitStock, setReason, settle, undoLoyalty, withTx } from '@hub/kit';
import { takeVisitMaterials } from './salon.materials.js';
import { calcBarTotal, discountFromPercent } from '@modules/club/sessions/index.js';
import { outsideSchedule } from './salon.slots.js';
import { assertMaster, assertVisitAccess, canAll, canSeeAll } from './salon.access.js';
import { OPEN, durationOf, isOverlap, loadServices, lockVisit, one, replaceItems, visitView } from './salon.visits.model.js';
import { applyGiftCard } from './salon.gifts.service.js';
import { applySalonPass } from './salon.passes.service.js';
import { createSchema, updateSchema, startVisitSchema, closeSchema, cancelVisitSchema } from './salon.visits.schema.js';
import type { VisitsDay } from './salon.types.js';

export async function listVisits(user: AuthUser, date: string): Promise<VisitsDay> {
  const params: unknown[] = [config.businessTimezone, date];
  let mine = '';
  if (!canSeeAll(user)) {
    params.push(user.id);
    // Мастер видит свои визиты и общую очередь «к любому мастеру»
    mine = ` AND (v.master_id = $3 OR (v.status = 'waiting' AND v.master_id IS NULL))`;
  }
  const rows = await visitView(
    pool,
    null,
    `(((COALESCE(v.starts_at, v.queued_at, v.created_at) AT TIME ZONE $1)::date = $2::date)
       OR v.status IN ('waiting', 'in_service', 'finished'))${mine}`,
    params,
  );
  return { date, visits: rows };
}

export async function getVisit(id: number, user: AuthUser) {
  const v = await one(pool, id);
  if (!v) throw new HttpError(404, 'Визит не найден');
  // Владелец и отчёты — только просмотр
  if (!canSeeAll(user)) assertVisitAccess(user, v.masterId, { allowUnassigned: v.status === 'waiting' });
  return (v);
}

/** Запись вне рабочего времени мастера — только с подтверждением кассира */
async function assertInSchedule(db: Db, masterId: number, from: Date, to: Date, force?: boolean) {
  if (force) return;
  const why = await outsideSchedule(db, masterId, from, to);
  if (why) throw new HttpError(409, `${why}. Всё равно записать?`, 'OUTSIDE_SCHEDULE', 'startsAt');
}

export async function createVisit(d: z.infer<typeof createSchema>, user: AuthUser) {
  const id = await withTx(async (client) => {
    if (d.masterId) await assertMaster(client, d.masterId);
    const services = await loadServices(client, d.serviceIds);
    const customerId = d.customer ? await resolveCustomer(client, d.customer, false) : null;
    let startsAt: Date | null = null;
    let endsAt: Date | null = null;
    if (d.kind === 'booking') {
      startsAt = new Date(d.startsAt!);
      if (startsAt.getTime() < Date.now() - 15 * 60_000) throw new HttpError(400, 'Время записи уже прошло', 'VALIDATION', 'startsAt');
      endsAt = new Date(startsAt.getTime() + durationOf(services) * 60_000);
      await assertInSchedule(client, d.masterId!, startsAt, endsAt, d.force);
    }
    try {
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO visits (customer_id, customer_name, master_id, status, starts_at, ends_at, queued_at, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [customerId, customerId ? '' : (d.customer?.customerName ?? ''), d.masterId ?? null, d.kind === 'booking' ? 'booked' : 'waiting',
         startsAt, endsAt, d.kind === 'queue' ? new Date() : null, d.note, user.id],
      );
      await replaceItems(client, rows[0].id, services);
      return rows[0].id;
    } catch (err) {
      if (isOverlap(err)) throw new HttpError(409, 'У мастера уже есть запись на это время', 'BUSY', 'startsAt');
      throw err;
    }
  });
  return (await one(pool, id));
}

export async function updateVisit(id: number, d: z.infer<typeof updateSchema>, user: AuthUser) {
  const moved = await withTx(async (client) => {
    const v = await lockVisit(client, id);
    if (!(OPEN as readonly string[]).includes(v.status)) throw new HttpError(409, 'Визит уже закрыт', 'NOT_ACTIVE');
    assertVisitAccess(user, v.master_id);
    // Передать клиента другому мастеру может только администратор
    if (d.masterId !== undefined && d.masterId !== v.master_id && !canAll(user)) {
      throw new HttpError(403, 'Передать клиента другому мастеру может администратор', 'FORBIDDEN', 'masterId');
    }
    const masterId = d.masterId === undefined ? v.master_id : d.masterId;
    if (masterId !== null && masterId !== v.master_id) await assertMaster(client, masterId);
    if (v.status === 'booked' && masterId === null) throw new HttpError(400, 'У записи должен быть мастер', 'VALIDATION', 'masterId');
    let services: Awaited<ReturnType<typeof loadServices>> | null = null;
    if (d.serviceIds) {
      services = await loadServices(client, d.serviceIds);
      await replaceItems(client, id, services);
    }
    const customerId = d.customer ? await resolveCustomer(client, d.customer, false) : undefined;
    let startsAt = v.starts_at;
    let endsAt = v.ends_at;
    if (v.status === 'booked' && (d.startsAt || services)) {
      startsAt = d.startsAt ? new Date(d.startsAt) : v.starts_at;
      const dur = services
        ? durationOf(services)
        : Math.max(15, Math.round((new Date(v.ends_at!).getTime() - new Date(v.starts_at!).getTime()) / 60_000));
      endsAt = new Date(new Date(startsAt!).getTime() + dur * 60_000);
    }
    // Перенесли запись или передали другому мастеру — проверяем его график
    if (v.status === 'booked' && masterId && (d.startsAt || d.masterId !== undefined)) {
      await assertInSchedule(client, masterId, new Date(startsAt!), new Date(endsAt!), d.force);
    }
    try {
      await client.query(
        `UPDATE visits SET master_id = $1, starts_at = $2, ends_at = $3, note = COALESCE($4, note),
                customer_id = CASE WHEN $5::boolean THEN $6 ELSE customer_id END,
                customer_name = CASE WHEN $5::boolean THEN $7 ELSE customer_name END,
                updated_at = now()
         WHERE id = $8`,
        [masterId, startsAt, endsAt, d.note ?? null, customerId !== undefined, customerId ?? null,
         customerId ? '' : (d.customer?.customerName ?? ''), id],
      );
    } catch (err) {
      if (isOverlap(err)) throw new HttpError(409, 'У мастера уже есть запись на это время', 'BUSY', 'startsAt');
      throw err;
    }
    return v.status === 'booked' && !!startsAt && new Date(startsAt).getTime() !== new Date(v.starts_at!).getTime();
  });
  // Перенесли время записи — клиент узнает в Telegram
  if (moved) void notifyClient(user.businessId!, id, 'moved');
  return (await one(pool, id));
}

/** Сообщение клиенту в бот (ошибка отправки не мешает работе кассира) */
async function notifyClient(businessId: number, visitId: number, kind: 'cancelled' | 'moved') {
  try {
    const { notifyVisitChanged } = await import('./salon.telegram.js');
    await notifyVisitChanged(businessId, visitId, kind);
  } catch (err) {
    console.error('[salon] клиенту не сообщили:', err instanceof Error ? err.message : err);
  }
}

export async function startVisit(id: number, b: z.infer<typeof startVisitSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const v = await lockVisit(client, id);
    if (v.status !== 'booked' && v.status !== 'waiting') throw new HttpError(409, 'Клиент уже у мастера или визит закрыт', 'NOT_ACTIVE');
    assertVisitAccess(user, v.master_id, { allowUnassigned: true });
    const masterId = canAll(user) ? (b.masterId ?? v.master_id) : user.id;
    if (!masterId) throw new HttpError(400, 'Выберите мастера', 'VALIDATION', 'masterId');
    await assertMaster(client, masterId);
    const busy = await client.query(`SELECT 1 FROM visits WHERE master_id = $1 AND status = 'in_service' AND id <> $2`, [masterId, id]);
    if (busy.rowCount) throw new HttpError(409, 'У мастера уже клиент — сначала закончите', 'MASTER_BUSY', 'masterId');
    await client.query(
      `UPDATE visits SET status = 'in_service', master_id = $1, started_at = now(), updated_at = now() WHERE id = $2`,
      [masterId, id],
    );
  });
  return (await one(pool, id));
}

export async function finishVisit(id: number, user: AuthUser) {
  await withTx(async (client) => {
    const v = await lockVisit(client, id);
    if (v.status !== 'in_service') throw new HttpError(409, 'Клиент не у мастера', 'NOT_ACTIVE');
    assertVisitAccess(user, v.master_id);
    const items = await client.query('SELECT 1 FROM visit_items WHERE visit_id = $1', [id]);
    if (!items.rowCount) throw new HttpError(400, 'Отметьте, какие услуги сделаны', 'VALIDATION', 'serviceIds');
    await client.query(`UPDATE visits SET status = 'finished', finished_at = now(), updated_at = now() WHERE id = $1`, [id]);
  });
  return (await one(pool, id));
}

export async function closeVisit(id: number, b: z.infer<typeof closeSchema>, user: AuthUser) {
  const result = await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const v = await lockVisit(client, id);
    if (v.status !== 'in_service' && v.status !== 'finished') {
      throw new HttpError(409, v.status === 'done' ? 'Визит уже оплачен' : 'Клиент ещё не был у мастера', 'NOT_ACTIVE');
    }
    // Мастер с правом оплаты принимает деньги только за свой визит
    if (!canAll(user) && v.master_id !== user.id) throw new HttpError(403, 'Это визит другого мастера', 'FORBIDDEN');
    if (!v.master_id) throw new HttpError(400, 'У визита нет мастера', 'VALIDATION', 'masterId');

    const items = await client.query<{ id: number; service_id: number | null; name: string; price: number; qty: number; svc_pct: string | null }>(
      `SELECT i.id, i.service_id, i.name, i.price, i.qty, s.commission_pct AS svc_pct
       FROM visit_items i LEFT JOIN services s ON s.id = i.service_id WHERE i.visit_id = $1 FOR UPDATE OF i`,
      [id],
    );
    if (!items.rowCount) throw new HttpError(400, 'В визите нет услуг', 'VALIDATION', 'serviceIds');
    const master = await client.query<{ commission_pct: string }>('SELECT commission_pct FROM users WHERE id = $1', [v.master_id]);
    const masterPct = Number(master.rows[0]?.commission_pct ?? 0);
    const servicesAmount = items.rows.reduce((s, i) => s + i.price * i.qty, 0);

    const sales = await client.query<{ id: number; total: string }>(
      `SELECT id, total FROM sales WHERE ref_type = 'visit' AND ref_id = $1 AND payment_method IS NULL AND deleted_at IS NULL FOR UPDATE`,
      [id],
    );
    const productsAmount = calcBarTotal(sales.rows);

    const base = servicesAmount + productsAmount;
    let discount = 0;
    let discountReason = '';
    if (b.discount && ((b.discount.amount ?? 0) > 0 || (b.discount.percent ?? 0) > 0)) {
      assertPerm(user, 'discount.apply', 'Нет права давать скидку');
      discount = b.discount.percent ? discountFromPercent(base, b.discount.percent) : Math.min(base, b.discount.amount ?? 0);
      discountReason = b.discount.reason.trim();
      if (discountReason.length < 2) throw new HttpError(400, 'Укажите причину скидки', 'VALIDATION', 'discountReason');
      const pct = base > 0 ? (discount / base) * 100 : 0;
      if (pct > user.discountLimitPct + 1e-9) throw new HttpError(403, `Ваш лимит скидки — ${user.discountLimitPct}%`, 'DISCOUNT_LIMIT', 'discount');
    }
    let total = Math.max(0, base - discount);
    const serviceShare = base > 0 ? servicesAmount / base : 0;
    const serviceDiscount = Math.round(discount * serviceShare);
    const servicesAfter = Math.max(0, servicesAmount - serviceDiscount);
    const pass = b.salonPassId
      ? await applySalonPass(client, {
          passId: b.salonPassId,
          customerId: v.customer_id,
          lines: items.rows,
          servicesAmount,
          servicesAfterDiscount: servicesAfter,
        })
      : null;
    const due = Math.max(0, total - (pass?.amount ?? 0));
    const gift = b.giftCardId && due > 0 ? await applyGiftCard(client, { giftId: b.giftCardId, amountDue: due }) : null;
    let cashDue = Math.max(0, due - (gift?.amount ?? 0));
    // Баллы клиента — после абонемента и сертификата, на то, что осталось оплатить. Мастер получает процент как обычно
    let pointsUsed = 0;
    if (b.loyalty?.redeem && cashDue > 0) {
      pointsUsed = (await redeemPoints(client, { customerId: b.loyalty.customerId, points: b.loyalty.redeem, base: cashDue, reason: `Визит #${id}`, ref: { visitId: id }, userId: user.id })).points;
      discount += pointsUsed;
      discountReason = [discountReason, `баллы ${pointsUsed}`].filter(Boolean).join('; ');
      total -= pointsUsed;
      cashDue -= pointsUsed;
    }

    let settlement = b.settlement;
    if (b.payRest && cashDue > 0) {
      const parts = settlement.payments.reduce((s, p) => s + p.amount, 0);
      if (cashDue - parts > 0) settlement = { ...settlement, payments: [...settlement.payments, { method: b.payRest, amount: cashDue - parts }] };
    }
    const r = await settle(client, {
      due: cashDue,
      settlement,
      source: 'visit',
      ref: { type: 'visit', id },
      user,
      shiftId: shift.id,
      debtReason: 'Салон',
    });
    const pointsEarned = await earnPoints(client, { customerId: b.loyalty?.customerId ?? v.customer_id ?? r.customerId, paid: r.paid, reason: `Визит #${id}`, ref: { visitId: id }, userId: user.id });

    // Процент мастеру — от услуг (товары не в счёт); скидка уменьшает базу услуг пропорционально
    let commission = 0;
    for (const i of items.rows) {
      const pct = i.svc_pct !== null ? Number(i.svc_pct) : masterPct;
      const line = i.price * i.qty;
      const lineAfterDiscount = servicesAmount > 0 ? line - (serviceDiscount * line) / servicesAmount : line;
      const amount = Math.round((lineAfterDiscount * pct) / 100);
      commission += amount;
      await client.query(
        'UPDATE visit_items SET master_id = $1, commission_pct = $2, commission_amount = $3 WHERE id = $4',
        [v.master_id, pct, amount, i.id],
      );
    }

    // Материалы услуг уходят со склада; их себестоимость — в строках визита и в отчёте
    const materials = await takeVisitMaterials(client, id, user.id, items.rows);
    let materialsCost = 0;
    for (const [itemId, cost] of materials) {
      materialsCost += cost;
      await client.query('UPDATE visit_items SET materials_cost = $1 WHERE id = $2', [cost, itemId]);
    }

    const label = cashDue === 0 && gift ? 'certificate' : cashDue === 0 && pass ? 'membership' : (pass || gift) && cashDue > 0 ? 'mixed' : r.label;
    await client.query(
      `UPDATE visits SET status = 'done', materials_cost = $14, finished_at = COALESCE(finished_at, now()), services_amount = $1, products_amount = $2,
              discount_amount = $3, discount_reason = $4, total_due = $5, debt_amount = $6, payment_method = $7,
              commission_amount = $8, shift_id = $9, closed_by = $10, customer_id = COALESCE(customer_id, $11),
              note = CASE WHEN $12 = '' THEN note ELSE $12 END, salon_pass_id = $15, pass_amount = $16,
              gift_card_id = $17, gift_amount = $18, updated_at = now()
       WHERE id = $13`,
      [servicesAmount, productsAmount, discount, discountReason, total, r.debtAmount, label, commission, shift.id, user.id,
       r.customerId, b.note, id, materialsCost, pass?.passId ?? null, pass?.amount ?? 0, gift?.giftId ?? null, gift?.amount ?? 0],
    );
    if (sales.rows.length) {
      changed('sales');
      await client.query('UPDATE sales SET payment_method = $1, customer_id = COALESCE(customer_id, $2) WHERE id = ANY($3::int[])', [
        label,
        r.customerId ?? v.customer_id,
        sales.rows.map((s) => s.id),
      ]);
    }
    // Процент мастера в «Зарплате» считается с оплаченных визитов — экраны «Зарплаты» узнают сами (живые данные)
    changed('payroll');
    if (discount > 0) await audit(client, user.id, 'visit.discount', 'visit', id, null, { discount, reason: discountReason });
    return { total, commission, paymentMethod: label, debtAmount: r.debtAmount, passAmount: pass?.amount ?? 0, giftAmount: gift?.amount ?? 0, pointsUsed, pointsEarned };
  });
  return ({ ...(await one(pool, id)), ...result });
}

/**
 * Отменить оплату визита (ошиблись суммой, способом или клиент недоволен): деньги, долг, баллы, абонемент, сертификат и материалы —
 * обратно, а визит снова ждёт оплаты. Дальше — оплатить как надо или отменить совсем. Только пока открыта смена, в которой заплатили.
 */
export async function unpayVisit(id: number, reason: string, user: AuthUser) {
  const refunded = await withTx(async (client) => {
    const v = await lockVisit(client, id);
    if (v.status !== 'done') throw new HttpError(409, 'Визит не оплачен — отменять нечего', 'NOT_PAID');
    const { rows } = await client.query<{ shift_id: number | null; total_due: string; salon_pass_id: number | null; gift_card_id: number | null; gift_amount: string }>(
      'SELECT shift_id, total_due, salon_pass_id, gift_card_id, gift_amount FROM visits WHERE id = $1',
      [id],
    );
    const paid = rows[0];
    const late = 'Смена с этой оплатой уже сдана — её деньги не меняются. Деньги клиенту верните из кассы расходом с пояснением';
    await assertShiftNotClosed(client, paid.shift_id, late);
    await setReason(client, `Оплата визита #${id} отменена: ${reason}`);
    const debts = await client.query<{ id: number }>(`SELECT id FROM debts WHERE ref_type = 'visit' AND ref_id = $1 AND voided_at IS NULL ORDER BY id FOR UPDATE`, [id]);
    // Долг за визит успели вернуть — вернутся и эти деньги
    const back = await client.query<{ id: number; amount: string; method: string; shift_id: number | null; debt_id: number | null }>(
      `UPDATE payments SET voided_at = now()
       WHERE voided_at IS NULL AND ((ref_type = 'visit' AND ref_id = $1) OR debt_id = ANY($2::int[]))
       RETURNING id, amount, method, shift_id, debt_id`,
      [id, debts.rows.map((d) => d.id)],
    );
    for (const p of back.rows) {
      await assertShiftNotClosed(client, p.shift_id, late);
      if (p.debt_id) await queueDebtPaymentVoid(client, { paymentId: p.id, amount: num(p.amount), method: p.method, userId: user.id });
      else await queueRefund(client, { ref: { type: 'visit', id }, amount: num(p.amount), method: p.method, userId: user.id, title: `Оплата визита #${id} отменена` });
    }
    await client.query(`UPDATE debts SET voided_at = now() WHERE id = ANY($1::int[])`, [debts.rows.map((d) => d.id)]);
    // Абонемент или сертификат успели отменить: за остаток деньги уже отданы, поэтому он снова действует — ровно на то, что вернул этот визит
    if (paid.salon_pass_id)
      await client.query(`UPDATE customer_salon_passes SET visits_left = CASE status WHEN 'cancelled' THEN 1 ELSE visits_left + 1 END, status = 'active' WHERE id = $1`, [paid.salon_pass_id]);
    if (paid.gift_card_id)
      await client.query(`UPDATE salon_gift_cards SET balance = CASE status WHEN 'cancelled' THEN $2::bigint ELSE balance + $2::bigint END, status = 'active' WHERE id = $1`, [paid.gift_card_id, paid.gift_amount]);
    await undoLoyalty(client, { visitId: id }, user.id);
    await restoreVisitStock(client, id, user.id);
    // Товары остаются в счёте визита неоплаченными
    await client.query(`UPDATE sales SET payment_method = NULL WHERE ref_type = 'visit' AND ref_id = $1 AND deleted_at IS NULL`, [id]);
    changed('sales');
    await client.query('UPDATE visit_items SET commission_amount = 0, materials_cost = 0 WHERE visit_id = $1', [id]);
    await client.query(
      `UPDATE visits SET status = 'finished', materials_cost = 0, services_amount = 0, products_amount = 0, discount_amount = 0, discount_reason = '',
              total_due = NULL, debt_amount = 0, payment_method = NULL, commission_amount = 0, shift_id = NULL, closed_by = NULL,
              salon_pass_id = NULL, pass_amount = 0, gift_card_id = NULL, gift_amount = 0, updated_at = now()
       WHERE id = $1`,
      [id],
    );
    changed('payroll');
    const out = moneyBack(back.rows);
    await audit(client, user.id, 'visit.unpay', 'visit', id, { total: num(paid.total_due) }, out, reason);
    return out;
  });
  /** refunded — сколько вернуть клиенту: наличными из кассы и на карту */
  return { ...(await one(pool, id)), refunded };
}

export async function cancelVisit(id: number, b: z.infer<typeof cancelVisitSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const v = await lockVisit(client, id);
    if (!(OPEN as readonly string[]).includes(v.status)) throw new HttpError(409, 'Визит уже закрыт', 'NOT_ACTIVE');
    assertVisitAccess(user, v.master_id);
    const goods = await client.query(`SELECT 1 FROM sales WHERE ref_type = 'visit' AND ref_id = $1 AND deleted_at IS NULL AND payment_method IS NULL`, [id]);
    if (goods.rowCount) throw new HttpError(409, 'В чеке есть товары — оплатите визит или удалите товары', 'HAS_GOODS');
    if (!b.noShow && (v.status === 'in_service' || v.status === 'finished') && b.reason.length < 2) {
      throw new HttpError(400, 'Клиент уже был у мастера — укажите причину отмены', 'VALIDATION', 'reason');
    }
    await client.query(
      `UPDATE visits SET status = $1, cancel_reason = $2, updated_at = now() WHERE id = $3`,
      [b.noShow ? 'no_show' : 'cancelled', b.reason, id],
    );
    if (v.status === 'in_service' || v.status === 'finished') {
      await audit(client, user.id, 'visit.cancel', 'visit', id, { status: v.status }, { status: 'cancelled' }, b.reason);
    }
    return v.status;
  }).then(async (was) => {
    // Салон отменил запись — клиент узнает в Telegram (если на связи)
    if (was === 'booked' && !b.noShow) void notifyClient(user.businessId!, id, 'cancelled');
  });
  return (await one(pool, id));
}
