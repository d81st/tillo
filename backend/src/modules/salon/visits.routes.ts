import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { assertPerm, requirePerm } from '../../middleware/auth.js';
import { withTx, type Db } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { requireOpenShift } from '../../lib/shift.js';
import { resolveCustomer } from '../../lib/customers.js';
import { settle, settlementSchema } from '../../lib/settlement.js';
import { config } from '../../config.js';
import { todayInClubTz } from '../../lib/clock.js';
import { calcBarTotal, discountFromPercent } from '../sessions/billing.js';
import { outsideSchedule } from '../../lib/salonSchedule.js';
import { assertMaster, assertVisitAccess, canAll, canSeeAll } from './access.js';
import { OPEN, durationOf, isOverlap, loadServices, lockVisit, one, replaceItems, visitView } from './visits.model.js';

export const visitsRouter = Router();

// День салона: записи на этот день + живая очередь + кто сейчас у мастеров и ждёт оплаты
visitsRouter.get(
  '/visits',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    if (!canSeeAll(user)) assertPerm(user, 'visits.own', 'Недостаточно прав для этого действия');
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : todayInClubTz();
    const params: unknown[] = [config.clubTimezone, date];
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
    res.json({ date, visits: rows });
  }),
);

visitsRouter.get(
  '/visits/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const v = await one(pool, parseId(req.params.id));
    if (!v) throw new HttpError(404, 'Визит не найден');
    // Владелец и отчёты — только просмотр
    if (!canSeeAll(req.user!)) assertVisitAccess(req.user!, v.masterId, { allowUnassigned: v.status === 'waiting' });
    res.json(v);
  }),
);

const customerSchema = z.object({
  customerId: z.number().int().positive().optional(),
  customerName: z.string().trim().max(80).optional(),
  phone: z.string().max(30).optional(),
});

const createSchema = z
  .object({
    kind: z.enum(['booking', 'queue']),
    masterId: z.number().int().optional(),
    startsAt: z.string().datetime({ offset: true }).optional(),
    serviceIds: z.array(z.number().int()).max(20).default([]),
    customer: customerSchema.optional(),
    note: z.string().trim().max(500).optional().default(''),
    // Записать, даже если мастер в это время не работает по графику
    force: z.boolean().optional(),
  })
  .refine((d) => d.kind === 'queue' || (d.masterId && d.startsAt), { message: 'Для записи выберите мастера и время', path: ['startsAt'] });

/** Запись вне рабочего времени мастера — только с подтверждением кассира */
async function assertInSchedule(db: Db, masterId: number, from: Date, to: Date, force?: boolean) {
  if (force) return;
  const why = await outsideSchedule(db, masterId, from, to);
  if (why) throw new HttpError(409, `${why}. Всё равно записать?`, 'OUTSIDE_SCHEDULE', 'startsAt');
}

// Записать к мастеру на время или поставить в живую очередь
visitsRouter.post(
  '/visits',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const d = parseBody(createSchema, req.body);
    const user = req.user!;
    // Мастер записывает только к себе
    if (!canAll(user) && d.masterId !== user.id) throw new HttpError(403, 'Мастер записывает клиента только к себе', 'FORBIDDEN', 'masterId');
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
    res.status(201).json(await one(pool, id));
  }),
);

const updateSchema = z.object({
  masterId: z.number().int().nullable().optional(),
  startsAt: z.string().datetime({ offset: true }).optional(),
  serviceIds: z.array(z.number().int()).max(20).optional(),
  customer: customerSchema.optional(),
  note: z.string().trim().max(500).optional(),
  force: z.boolean().optional(),
});

// Поменять услуги, мастера, время, клиента — пока визит не оплачен
visitsRouter.put(
  '/visits/:id(\\d+)',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(updateSchema, req.body);
    const user = req.user!;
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
    if (moved) void notifyClient(user.clubId!, id, 'moved');
    res.json(await one(pool, id));
  }),
);

/** Сообщение клиенту в бот (ошибка отправки не мешает работе кассира) */
async function notifyClient(clubId: number, visitId: number, kind: 'cancelled' | 'moved') {
  try {
    const { notifyVisitChanged } = await import('../telegram/booking.js');
    await notifyVisitChanged(clubId, visitId, kind);
  } catch (err) {
    console.error('[salon] клиенту не сообщили:', err instanceof Error ? err.message : err);
  }
}

// Клиент сел к мастеру: из записи или из очереди. Мастер из очереди «к любому» берёт клиента себе
visitsRouter.post(
  '/visits/:id(\\d+)/start',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(z.object({ masterId: z.number().int().optional() }), req.body ?? {});
    const user = req.user!;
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
    res.json(await one(pool, id));
  }),
);

// Мастер закончил — клиент идёт платить
visitsRouter.post(
  '/visits/:id(\\d+)/finish',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    await withTx(async (client) => {
      const v = await lockVisit(client, id);
      if (v.status !== 'in_service') throw new HttpError(409, 'Клиент не у мастера', 'NOT_ACTIVE');
      assertVisitAccess(req.user!, v.master_id);
      const items = await client.query('SELECT 1 FROM visit_items WHERE visit_id = $1', [id]);
      if (!items.rowCount) throw new HttpError(400, 'Отметьте, какие услуги сделаны', 'VALIDATION', 'serviceIds');
      await client.query(`UPDATE visits SET status = 'finished', finished_at = now(), updated_at = now() WHERE id = $1`, [id]);
    });
    res.json(await one(pool, id));
  }),
);

const closeSchema = z.object({
  settlement: settlementSchema.default({ payments: [] }),
  payRest: z.enum(['cash', 'card']).optional(),
  discount: z
    .object({
      amount: z.number().int().min(0).optional(),
      percent: z.number().int().min(0).max(100).optional(),
      reason: z.string().trim().max(200).default(''),
    })
    .optional(),
  note: z.string().max(500).optional().default(''),
});

// Оплата визита: услуги + товары − скидка; мастеру — процент от услуг
visitsRouter.post(
  '/visits/:id(\\d+)/close',
  requirePerm('visits.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(closeSchema, req.body, 'Укажите способ оплаты');
    const user = req.user!;
    const result = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const v = await lockVisit(client, id);
      if (v.status !== 'in_service' && v.status !== 'finished') {
        throw new HttpError(409, v.status === 'done' ? 'Визит уже оплачен' : 'Клиент ещё не был у мастера', 'NOT_ACTIVE');
      }
      // Мастер с правом оплаты принимает деньги только за свой визит
      if (!canAll(user) && v.master_id !== user.id) throw new HttpError(403, 'Это визит другого мастера', 'FORBIDDEN');
      if (!v.master_id) throw new HttpError(400, 'У визита нет мастера', 'VALIDATION', 'masterId');

      const items = await client.query<{ id: number; service_id: number | null; price: number; qty: number; svc_pct: string | null }>(
        `SELECT i.id, i.service_id, i.price, i.qty, s.commission_pct AS svc_pct
         FROM visit_items i LEFT JOIN services s ON s.id = i.service_id WHERE i.visit_id = $1 FOR UPDATE OF i`,
        [id],
      );
      if (!items.rowCount) throw new HttpError(400, 'В визите нет услуг', 'VALIDATION', 'serviceIds');
      const master = await client.query<{ commission_pct: string }>('SELECT commission_pct FROM users WHERE id = $1', [v.master_id]);
      const masterPct = Number(master.rows[0]?.commission_pct ?? 0);
      const servicesAmount = items.rows.reduce((s, i) => s + i.price * i.qty, 0);

      const sales = await client.query<{ id: number; total: string }>(
        `SELECT id, total FROM sales WHERE visit_id = $1 AND payment_method IS NULL AND deleted_at IS NULL FOR UPDATE`,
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
      const total = Math.max(0, base - discount);

      let settlement = b.settlement;
      if (b.payRest && total > 0) {
        const parts = settlement.payments.reduce((s, p) => s + p.amount, 0);
        if (total - parts > 0) settlement = { ...settlement, payments: [...settlement.payments, { method: b.payRest, amount: total - parts }] };
      }
      const r = await settle(client, {
        due: total,
        settlement,
        source: 'visit',
        visitId: id,
        user,
        shiftId: shift.id,
        debtReason: 'Салон',
      });

      // Процент мастеру — от услуг (товары не в счёт); скидка уменьшает базу услуг пропорционально
      const serviceShare = base > 0 ? servicesAmount / base : 0;
      const serviceDiscount = Math.round(discount * serviceShare);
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

      const label = r.label;
      await client.query(
        `UPDATE visits SET status = 'done', finished_at = COALESCE(finished_at, now()), services_amount = $1, products_amount = $2,
                discount_amount = $3, discount_reason = $4, total_due = $5, debt_amount = $6, payment_method = $7,
                commission_amount = $8, shift_id = $9, closed_by = $10, customer_id = COALESCE(customer_id, $11),
                note = CASE WHEN $12 = '' THEN note ELSE $12 END, updated_at = now()
         WHERE id = $13`,
        [servicesAmount, productsAmount, discount, discountReason, total, r.debtAmount, label, commission, shift.id, user.id,
         r.customerId, b.note, id],
      );
      if (sales.rows.length) {
        await client.query('UPDATE sales SET payment_method = $1, customer_id = COALESCE(customer_id, $2) WHERE id = ANY($3::int[])', [
          label,
          r.customerId ?? v.customer_id,
          sales.rows.map((s) => s.id),
        ]);
      }
      if (discount > 0) await audit(client, user.id, 'visit.discount', 'visit', id, null, { discount, reason: discountReason });
      return { total, commission, paymentMethod: label, debtAmount: r.debtAmount };
    });
    res.json({ ...(await one(pool, id)), ...result });
  }),
);

// Отмена записи / «не пришёл» — пока клиент не оплатил
visitsRouter.post(
  '/visits/:id(\\d+)/cancel',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(z.object({ reason: z.string().trim().max(200).optional().default(''), noShow: z.boolean().optional() }), req.body ?? {});
    const user = req.user!;
    await withTx(async (client) => {
      const v = await lockVisit(client, id);
      if (!(OPEN as readonly string[]).includes(v.status)) throw new HttpError(409, 'Визит уже закрыт', 'NOT_ACTIVE');
      assertVisitAccess(user, v.master_id);
      const goods = await client.query('SELECT 1 FROM sales WHERE visit_id = $1 AND deleted_at IS NULL AND payment_method IS NULL', [id]);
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
      if (was === 'booked' && !b.noShow) void notifyClient(user.clubId!, id, 'cancelled');
    });
    res.json(await one(pool, id));
  }),
);
