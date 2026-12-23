import { z } from 'zod';
import { assertPerm, assertShiftNotClosed, audit, type AuthUser, can, changed, type Db, earnPoints, forgetHeaderMoney, HttpError, methodLabel, num, payBack, queueDebtPaymentVoid, queueRefund, redeemPoints, requireOpenShift, setReason, settle, undoLoyalty, withTx } from '@hub/kit';
import { calcBarTotal, calcEarlyCharge, calcMinutes, calcTimeCharge, calcTotalDue, discountFromPercent, sessionForgotten } from './sessions.billing.js';
import { lockSessionDebts, sessionBarTotal, sessionPaid } from './sessions.service.js';
import { lockActive } from './sessions.context.js';
import { applyMembership } from '../memberships/index.js';
import { closeSchema } from './sessions.close.schema.js';

/** Причина в журнале долга: скидка при закрытии уменьшила долг, взятый при старте */
const recountReason = (id: number) => `Пересчёт сессии #${id}: скидка после предоплаты`;

export async function closeSession(id: number, b: z.infer<typeof closeSchema>, user: AuthUser) {
  const emergency = false;

  const result = await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const s = await lockActive(client, id);
    // Не billAt: сдвигом времени счёта порог не обойти
    if (sessionForgotten(s, new Date()) && !b.longConfirmed) {
      throw new HttpError(400, 'Сессия идёт дольше 6 часов. Проверьте сумму и подтвердите, что гость был здесь всё это время', 'LONG_SESSION');
    }
    let endedAt = new Date();
    if (b.billAt) {
      const t = new Date(b.billAt);
      const lag = endedAt.getTime() - t.getTime();
      if (lag >= 0 && lag <= 10 * 60 * 1000 && t.getTime() > new Date(s.started_at).getTime()) endedAt = t;
    }
    const pausedAt = s.paused_at ? new Date(s.paused_at) : null;
    const minutes = calcMinutes(new Date(s.started_at), endedAt, s.paused_seconds, pausedAt);
    const pausedTotal =
      s.paused_seconds + (pausedAt ? Math.max(0, Math.floor((endedAt.getTime() - pausedAt.getTime()) / 1000)) : 0);
    const charge = { mode: s.mode, minutes, hourlyRate: s.hourly_rate, plannedMinutes: s.planned_minutes, fixedAmount: s.fixed_amount };
    const fullAmount = calcTimeCharge(charge);
    // Досрочно — только пока купленное время не вышло; иначе обычный расчёт
    const earlyAmount = b.early ? calcEarlyCharge(charge) : null;
    const early = earlyAmount !== null;
    const timeAmount = earlyAmount ?? fullAmount;
    const timeFinal = b.amountFinal ?? timeAmount;

    // Бар: блокируем чеки сессии и суммируем только sales.total
    const barSales = await client.query<{ id: number; total: string }>(
      `SELECT id, total FROM sales
       WHERE ref_type = 'session' AND ref_id = $1 AND payment_method IS NULL AND deleted_at IS NULL
       FOR UPDATE`,
      [id],
    );
    const barAmount = calcBarTotal(barSales.rows);

    // Скидка: только с правом, в пределах лимита и с обязательной причиной
    const base = timeFinal + barAmount;
    let discount = 0;
    let discountReason = '';
    if (b.discount && ((b.discount.amount ?? 0) > 0 || (b.discount.percent ?? 0) > 0)) {
      assertPerm(user, 'discount.apply', 'Нет права давать скидку');
      discount = b.discount.percent ? discountFromPercent(base, b.discount.percent) : Math.min(base, b.discount.amount ?? 0);
      discountReason = b.discount.reason.trim();
      if (discountReason.length < 2) {
        throw new HttpError(400, 'Укажите причину скидки', 'VALIDATION', 'discountReason');
      }
      const pct = base > 0 ? (discount / base) * 100 : 0;
      if (pct > user.discountLimitPct + 1e-9) {
        throw new HttpError(403, `Ваш лимит скидки — ${user.discountLimitPct}%`, 'DISCOUNT_LIMIT', 'discount');
      }
    }
    const alreadyPaid = await sessionPaid(client, id);
    const debts = await lockSessionDebts(client, id);
    let debtTotal = debts.reduce((sum, d) => sum + d.amount, 0);
    // Баллы клиента — скидка «Баллы» на то, что ещё не оплачено (предоплату баллами не меняют на деньги)
    let pointsUsed = 0;
    if (b.loyalty?.redeem) {
      pointsUsed = (await redeemPoints(client, {
        customerId: b.loyalty.customerId,
        points: b.loyalty.redeem,
        base: Math.max(0, base - discount - alreadyPaid - debtTotal),
        reason: `Сессия #${id}`,
        ref: { sessionId: id },
        userId: user.id,
      })).points;
      discount += pointsUsed;
      discountReason = [discountReason, `баллы ${pointsUsed}`].filter(Boolean).join('; ');
    }
    const totalDue = calcTotalDue(timeFinal, barAmount, discount);

    // Абонемент оплачивает время (не бар): минуты списываются, сумма — доля стоимости времени.
    // Не больше, чем осталось оплатить, — иначе «переплата» ушла бы возвратом живых денег
    let membership: { id: number; minutes: number; amount: number; customerId: number } | null = null;
    if (b.membershipId) {
      const m = await applyMembership(client, { membershipId: b.membershipId, sessionId: id, customerId: s.customer_id, customerName: s.customer_name ?? '', stationId: s.station_id, minutes, timeAmount: timeFinal, due: totalDue - alreadyPaid - debtTotal });
      membership = { id: b.membershipId, minutes: m.minutes, amount: Math.min(m.amount, Math.max(0, totalDue - alreadyPaid - debtTotal)), customerId: m.customerId };
    }
    const remaining = totalDue - alreadyPaid - debtTotal - (membership?.amount ?? 0);

    // Старый клиент присылает только paymentMethod — оплачиваем им весь остаток
    let settlement = b.settlement;
    if (b.paymentMethod && settlement.payments.length === 0 && !settlement.debt && remaining > 0) {
      settlement = { payments: [{ method: b.paymentMethod === 'transfer' ? 'card' : b.paymentMethod, amount: remaining }] };
    }
    if (b.payRest && remaining > 0) {
      const parts = settlement.payments.reduce((sum, x) => sum + x.amount, 0);
      if (remaining - parts > 0) {
        settlement = { ...settlement, payments: [...settlement.payments, { method: b.payRest, amount: remaining - parts }] };
      }
    }

    let paidNow = 0;
    let refund = 0;
    let customerId = s.customer_id ?? membership?.customerId ?? null;
    if (remaining >= 0) {
      const r = await settle(client, {
        due: remaining,
        settlement,
        source: 'session',
        ref: { type: 'session', id },
        user,
        shiftId: shift.id,
        debtReason: 'Сессия',
        at: endedAt,
      });
      paidNow = r.paid;
      debtTotal += r.debtAmount;
      customerId = customerId ?? r.customerId;
    } else {
      // Внесено больше, чем к оплате (скидка после предоплаты): сначала уменьшаем долг, затем возврат
      let excess = -remaining;
      // Уменьшить можно только то, что клиент ещё должен: вернул долг деньгами — деньгами и отдаём
      if (debtTotal > 0) {
        await setReason(client, recountReason(id));
        for (const d of debts) {
          const cut = Math.min(excess, Math.max(0, d.amount - d.writtenOff - d.paid));
          if (cut <= 0) continue;
          if (cut === d.amount) await client.query('UPDATE debts SET voided_at = now() WHERE id = $1', [d.id]);
          else await client.query('UPDATE debts SET amount = amount - $1 WHERE id = $2', [cut, d.id]);
          excess -= cut;
          debtTotal -= cut;
        }
      }
      // Деньгами — не больше, чем клиент отдал: списанный долг он не платил
      refund = Math.min(excess, alreadyPaid + debts.reduce((sum, d) => sum + d.paid, 0));
      debtTotal -= excess - refund;
      await payBack(client, { amount: refund, method: b.refundMethod, source: 'session', ref: { type: 'session', id }, userId: user.id, shiftId: shift.id, note: 'Возврат клиенту', at: endedAt });
    }

    // Баллы за оплату деньгами — за всю сессию (предоплата тоже), минус возврат
    const pointsEarned = await earnPoints(client, {
      customerId: b.loyalty?.customerId ?? customerId,
      paid: alreadyPaid + paidNow - refund,
      reason: `Сессия #${id}`,
      ref: { sessionId: id },
      userId: user.id,
    });

    // Итоговый способ оплаты сессии — по всем её платежам и долгу
    const methods = await client.query<{ method: string; total: string }>(
      `SELECT method, SUM(amount)::bigint AS total FROM payments
       WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL GROUP BY method`,
      [id],
    );
    const label = methodLabel(
      [
        ...methods.rows.map((m) => ({ method: m.method === 'transfer' ? 'card' : m.method, amount: num(m.total) })),
        ...(membership?.amount ? [{ method: 'membership', amount: membership.amount }] : []),
      ],
      debtTotal,
    );

    await client.query(
      `UPDATE sessions
       SET status = 'closed', ended_at = $1, minutes = $2, amount = $3, amount_final = $4,
           payment_method = $5, note = CASE WHEN $6 = '' THEN note ELSE $6 END, closed_by = $7,
           bar_amount = $8, total_due = $9, discount_amount = $10, discount_reason = $11,
           debt_amount = $12, paused_seconds = $13, paused_at = NULL, customer_id = $14, early_finish = $16,
           membership_id = $17, membership_minutes = $18, membership_amount = $19
       WHERE id = $15`,
      [
        endedAt,
        minutes,
        timeAmount,
        timeFinal,
        label,
        b.note,
        user.id,
        barAmount,
        totalDue,
        discount,
        discountReason,
        debtTotal,
        pausedTotal,
        customerId,
        id,
        early,
        membership?.id ?? null,
        membership?.minutes ?? 0,
        membership?.amount ?? 0,
      ],
    );
    if (membership) {
      await audit(client, user.id, 'session.membership', 'session', id, null, { membershipId: membership.id, minutes: membership.minutes, amount: membership.amount });
    }
    if (early) {
      await audit(client, user.id, 'session.early_finish', 'session', id, { amount: fullAmount, plannedMinutes: s.planned_minutes }, { amount: timeAmount, minutes });
    }
    if (barSales.rows.length) {
      changed('sales');
      await client.query(`UPDATE sales SET payment_method = $1, customer_id = COALESCE(customer_id, $2) WHERE id = ANY($3::int[])`, [
        label,
        customerId,
        barSales.rows.map((r) => r.id),
      ]);
    }
    if (b.amountFinal !== undefined && b.amountFinal !== timeAmount) {
      await audit(client, user.id, 'session.amount_override', 'session', id, { amount: timeAmount }, { amount: timeFinal }, b.note);
    }
    if (discount > 0) {
      await audit(client, user.id, 'session.discount', 'session', id, null, { discount, reason: discountReason });
    }
    if (emergency) {
      await audit(client, user.id, 'session.emergency_stop', 'session', id, null, { minutes, totalDue }, b.emergencyReason);
    }

    return {
      id,
      minutes,
      amount: timeAmount,
      amountFinal: timeFinal,
      barAmount,
      discount,
      discountReason,
      totalAmount: totalDue,
      prepaid: alreadyPaid,
      paidNow,
      debtAmount: debtTotal,
      refund,
      paymentMethod: label,
      membershipMinutes: membership?.minutes ?? 0,
      pointsUsed,
      pointsEarned,
      membershipAmount: membership?.amount ?? 0,
      endedAt,
    };
  });
  return (result);
}

export async function cancelSession(id: number, user: AuthUser, reason: string) {
  await withTx(async (client) => {
    const s = await lockActive(client, id);
    if (!can(user, 'session.void')) {
      const ageMs = Date.now() - new Date(s.started_at).getTime() - (s.late_minutes ?? 0) * 60_000;
      if (ageMs > 5 * 60 * 1000) {
        throw new HttpError(403, 'Отменить сессию старше 5 минут может только администратор', 'FORBIDDEN');
      }
    }
    const bar = await sessionBarTotal(client, id);
    if (bar > 0) {
      throw new HttpError(409, 'На сессии есть товары бара — удалите их или закройте сессию с оплатой');
    }
    // Предоплата возвращается клиенту: платежи и долг сессии аннулируются. Долг успели вернуть — отменяется и его оплата.
    // Онлайн-предоплата уже списана с карты: заявка попадает в «не проведённые» с пометкой «верните деньги гостю»
    await setReason(client, `Сессия #${id} отменена${reason ? `: ${reason}` : ''}`);
    const debts = await lockSessionDebts(client, id);
    const back = await client.query<{ id: number; amount: string; method: string; shift_id: number | null; debt_id: number | null }>(
      `UPDATE payments SET voided_at = now()
       WHERE voided_at IS NULL AND ((ref_type = 'session' AND ref_id = $1) OR debt_id = ANY($2::int[]))
       RETURNING id, amount, method, shift_id, debt_id`,
      [id, debts.map((d) => d.id)],
    );
    for (const p of back.rows) {
      await assertShiftNotClosed(client, p.shift_id, 'Оплата уже вошла в сданную смену — отменить сессию нельзя, закройте её со скидкой');
      if (p.debt_id) await queueDebtPaymentVoid(client, { paymentId: p.id, amount: num(p.amount), method: p.method, userId: user.id });
      else await queueRefund(client, { ref: { type: 'session', id }, amount: num(p.amount), method: p.method, userId: user.id, title: `Сессия #${id} отменена` });
    }
    await client.query(`UPDATE debts SET voided_at = now() WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL`, [id]);
    await client.query(
      `UPDATE sessions SET status = 'cancelled', ended_at = now(), closed_by = $1, paused_at = NULL,
              note = CASE WHEN $2 = '' THEN note ELSE $2 END
       WHERE id = $3`,
      [user.id, reason, id],
    );
    await audit(client, user.id, 'session.cancel', 'session', id, null, null, reason);
  });
  return ({ ok: true });
}

/** Долг, который уменьшили при закрытии (скидка после предоплаты в долг), — новой записью: старую вернуть нельзя */
const REISSUED = 'Долг за сессию: оплату отменили';

/** Стол, на который вернуть сессию: свой, а если за ним уже играют — свободный, сначала из той же зоны */
async function freeStation(db: Db, stationId: number): Promise<{ id: number; name: string }> {
  const { rows } = await db.query<{ id: number; name: string }>(
    `SELECT st.id, st.name FROM stations st
     WHERE (st.is_active OR st.id = $1) AND NOT EXISTS (SELECT 1 FROM sessions x WHERE x.station_id = st.id AND x.status = 'active')
     ORDER BY st.id = $1 DESC, st.zone = (SELECT zone FROM stations WHERE id = $1) DESC, st.sort_order, st.id
     LIMIT 1 FOR UPDATE`,
    [stationId],
  );
  if (!rows[0]) throw new HttpError(409, 'Все столы заняты, а сессии нужен стол, чтобы закрыть её заново. Освободится любой — повторите', 'STATION_BUSY');
  return rows[0];
}

/**
 * Отменить оплату закрытой сессии (ошиблись суммой, способом или столом): деньги, долг, баллы и часы абонемента — обратно, а сессия
 * снова открыта на паузе с той же минуты — счёт будет тот же. Дальше её закрывают как надо, продолжают или отменяют.
 * Предоплата остаётся в кассе: её берут при старте, и открытой сессии она нужна. Только пока смена не сдана.
 */
export async function unpaySession(id: number, reason: string, user: AuthUser) {
  const out = await withTx(async (client) => {
    const { rows } = await client.query<{ status: string; shift_id: number | null; station_id: number; ended_at: Date; total_due: string | null; membership_id: number | null; membership_minutes: number }>(
      'SELECT status, shift_id, station_id, ended_at, total_due, membership_id, membership_minutes FROM sessions WHERE id = $1 FOR UPDATE',
      [id],
    );
    const s = rows[0];
    if (!s) throw new HttpError(404, 'Сессия не найдена');
    if (s.status !== 'closed') throw new HttpError(409, 'Сессия не закрыта — отменять нечего', 'NOT_PAID');
    const late = 'Смена с этой оплатой уже сдана — её деньги не меняются. Деньги клиенту верните из кассы расходом с пояснением';
    await assertShiftNotClosed(client, s.shift_id, late);
    const station = await freeStation(client, s.station_id);
    await setReason(client, `Оплата сессии #${id} отменена: ${reason}`);

    // Долг, записанный при закрытии (время записи — конец сессии); взятый при старте остаётся вместе с предоплатой
    const debts = await client.query<{ id: number }>(
      `SELECT id FROM debts WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL AND created_at >= $2 AND reason <> $3 ORDER BY id FOR UPDATE`,
      [id, s.ended_at, REISSUED],
    );
    const debtIds = debts.rows.map((d) => d.id);
    // Долг успели вернуть — вернутся и эти деньги. Минус — возврат клиенту при закрытии: его отменяем так же
    const back = await client.query<{ id: number; amount: string; method: string; shift_id: number | null; debt_id: number | null }>(
      `UPDATE payments SET voided_at = now()
       WHERE voided_at IS NULL AND ((ref_type = 'session' AND ref_id = $1 AND kind <> 'prepaid') OR debt_id = ANY($2::int[]))
       RETURNING id, amount, method, shift_id, debt_id`,
      [id, debtIds],
    );
    for (const p of back.rows) {
      await assertShiftNotClosed(client, p.shift_id, late);
      if (p.debt_id) await queueDebtPaymentVoid(client, { paymentId: p.id, amount: num(p.amount), method: p.method, userId: user.id });
      else await queueRefund(client, { ref: { type: 'session', id }, amount: num(p.amount), method: p.method, userId: user.id, title: `Оплата сессии #${id} отменена` });
    }
    await client.query('UPDATE debts SET voided_at = now() WHERE id = ANY($1::int[])', [debtIds]);
    // Скидка при закрытии уменьшила долг, взятый при старте, — без неё клиент должен столько же, сколько брал
    const cut = await client.query<{ customer_id: number; n: string }>(
      `SELECT d.customer_id, SUM(-l.amount)::bigint AS n
       FROM debt_ledger l JOIN debts d ON d.id = l.debt_id
       WHERE d.ref_type = 'session' AND d.ref_id = $1
         AND ((l.kind = 'correction' AND l.reason = $2) OR (l.kind = 'charge' AND d.reason = $3))
       GROUP BY d.customer_id`,
      [id, recountReason(id), REISSUED],
    );
    for (const c of cut.rows) {
      if (num(c.n) <= 0) continue;
      await client.query(
        `INSERT INTO debts (customer_id, amount, reason, source, ref_type, ref_id, shift_id, created_by) VALUES ($1, $2, $3, 'session', 'session', $4, $5, $6)`,
        [c.customer_id, c.n, REISSUED, id, s.shift_id, user.id],
      );
    }
    if (s.membership_id) await client.query('UPDATE customer_memberships SET minutes_left = minutes_left + $2 WHERE id = $1', [s.membership_id, s.membership_minutes]);
    await undoLoyalty(client, { sessionId: id }, user.id);
    await client.query(`UPDATE sales SET payment_method = NULL WHERE ref_type = 'session' AND ref_id = $1 AND deleted_at IS NULL`, [id]);
    changed('sales');
    changed('debts');
    // Пауза с минуты закрытия: время стоит, и счёт — тот же до сума
    await client.query(
      `UPDATE sessions SET status = 'active', station_id = $2, paused_at = ended_at, ended_at = NULL, minutes = NULL, amount = NULL, amount_final = NULL,
              payment_method = NULL, closed_by = NULL, bar_amount = NULL, total_due = NULL, discount_amount = 0, discount_reason = '',
              debt_amount = 0, early_finish = FALSE, membership_id = NULL, membership_minutes = 0, membership_amount = 0
       WHERE id = $1`,
      [id, station.id],
    );
    const sum = (m: 'cash' | 'card') => back.rows.filter((p) => (p.method === 'cash') === (m === 'cash')).reduce((x, p) => x + num(p.amount), 0);
    const refunded = { cash: sum('cash'), card: sum('card') };
    await audit(client, user.id, 'session.unpay', 'session', id, { total: num(s.total_due), stationId: s.station_id }, { ...refunded, stationId: station.id }, reason);
    /** refunded — сколько вернуть клиенту (минус — взять с него: при закрытии ему возвращали); moved — его стол заняли, сессия на другом */
    return { id, station: station.name, moved: station.id !== s.station_id, refunded };
  });
  forgetHeaderMoney(user.businessId);
  return out;
}
