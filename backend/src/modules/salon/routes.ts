import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { requireModule } from '../../lib/modules.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { assertPerm, authRequired, can, requirePerm, type AuthUser } from '../../middleware/auth.js';
import { withTx, num, type Db } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { requireOpenShift } from '../../lib/shift.js';
import { resolveCustomer } from '../../lib/customers.js';
import { settle, settlementSchema } from '../../lib/settlement.js';
import { config } from '../../config.js';
import { todayInClubTz } from '../../lib/clock.js';
import { clubDayRange } from '../../lib/period.js';
import { calcBarTotal, discountFromPercent } from '../sessions/billing.js';

/**
 * Салон / парикмахерская: услуги, мастера, визиты.
 * Визит — запись к мастеру на время (booked) или клиент в живой очереди (waiting) →
 * у мастера (in_service) → мастер закончил (finished) → оплачен (done). Отмена и «не пришёл» — с причиной.
 * Оплата идёт через общую кассу смены, мастеру начисляется процент от услуг.
 */
export const salonRouter = Router();
salonRouter.use(authRequired, requireModule('salon'));

const OPEN = ['booked', 'waiting', 'in_service', 'finished'] as const;

/* ============================== Услуги ============================== */

function serviceView(r: Record<string, unknown>) {
  return {
    id: r.id as number,
    name: r.name as string,
    category: r.category as string,
    price: r.price as number,
    durationMin: r.duration_min as number,
    commissionPct: r.commission_pct === null ? null : Number(r.commission_pct),
    isActive: r.is_active as boolean,
    sortOrder: r.sort_order as number,
  };
}

salonRouter.get(
  '/services',
  asyncHandler(async (req, res) => {
    const all = can(req.user, 'services.manage');
    const { rows } = await query(`SELECT * FROM services ${all ? '' : 'WHERE is_active'} ORDER BY sort_order, id`);
    res.json(rows.map(serviceView));
  }),
);

const serviceSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название услуги').max(80, 'Название — до 80 символов'),
  category: z.string().trim().max(40).optional().default(''),
  price: z.number().int().min(0, 'Цена не может быть отрицательной'),
  durationMin: z.number().int().min(5, 'Длительность — от 5 минут').max(600, 'Длительность — до 10 часов'),
  commissionPct: z.number().min(0).max(100, 'Процент — до 100').nullable().optional().default(null),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional().default(0),
});

salonRouter.post(
  '/services',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(serviceSchema, req.body);
    const { rows } = await query(
      `INSERT INTO services (name, category, price, duration_min, commission_pct, is_active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [d.name, d.category, d.price, d.durationMin, d.commissionPct, d.isActive, d.sortOrder],
    );
    await audit(pool, req.user!.id, 'service.create', 'service', rows[0].id, null, { name: d.name, price: d.price });
    res.status(201).json(serviceView(rows[0]));
  }),
);

salonRouter.put(
  '/services/:id(\\d+)',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(serviceSchema, req.body);
    const old = await query('SELECT price, commission_pct FROM services WHERE id = $1', [id]);
    if (!old.rows[0]) throw new HttpError(404, 'Услуга не найдена');
    const { rows } = await query(
      `UPDATE services SET name = $1, category = $2, price = $3, duration_min = $4, commission_pct = $5, is_active = $6, sort_order = $7
       WHERE id = $8 RETURNING *`,
      [d.name, d.category, d.price, d.durationMin, d.commissionPct, d.isActive, d.sortOrder, id],
    );
    const o = old.rows[0];
    if (o.price !== d.price || (o.commission_pct === null ? null : Number(o.commission_pct)) !== d.commissionPct) {
      await audit(pool, req.user!.id, 'service.price_change', 'service', id,
        { price: o.price, commissionPct: o.commission_pct === null ? null : Number(o.commission_pct) },
        { price: d.price, commissionPct: d.commissionPct });
    }
    res.json(serviceView(rows[0]));
  }),
);

/* ============================== Мастера ============================== */

salonRouter.get(
  '/masters',
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT u.id, COALESCE(NULLIF(u.full_name, ''), u.username) AS name, u.commission_pct,
              (SELECT v.id FROM visits v WHERE v.master_id = u.id AND v.status = 'in_service' LIMIT 1) AS busy_visit_id
       FROM users u
       WHERE u.is_active AND (u.is_master OR u.role = 'master')
       ORDER BY name`,
    );
    res.json(rows.map((r) => ({ id: r.id, name: r.name, commissionPct: Number(r.commission_pct), busyVisitId: r.busy_visit_id })));
  }),
);

/* ============================== Визиты ============================== */

/** Всё про салон — администратор / кассир; мастер с visits.own — только свои визиты и общую очередь */
function canAll(user: AuthUser) {
  return can(user, 'visits.manage');
}
function assertVisitAccess(user: AuthUser, masterId: number | null, opts: { allowUnassigned?: boolean } = {}) {
  if (canAll(user)) return;
  assertPerm(user, 'visits.own', 'Недостаточно прав для этого действия');
  if (masterId === user.id) return;
  if (opts.allowUnassigned && masterId === null) return;
  throw new HttpError(403, 'Это визит другого мастера', 'FORBIDDEN');
}

async function assertMaster(db: Db, masterId: number) {
  const { rows } = await db.query(`SELECT 1 FROM users WHERE id = $1 AND is_active AND (is_master OR role = 'master')`, [masterId]);
  if (!rows[0]) throw new HttpError(400, 'Мастер не найден', 'VALIDATION', 'masterId');
}

interface VisitRow {
  id: number;
  status: (typeof OPEN)[number] | 'done' | 'cancelled' | 'no_show';
  master_id: number | null;
  customer_id: number | null;
  customer_name: string;
  starts_at: Date | null;
  ends_at: Date | null;
}

async function lockVisit(db: Db, id: number): Promise<VisitRow> {
  const { rows } = await db.query<VisitRow>(
    'SELECT id, status, master_id, customer_id, customer_name, starts_at, ends_at FROM visits WHERE id = $1 FOR UPDATE',
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Визит не найден');
  return rows[0];
}

/** Услуги визита по списку id (с повторами): цена и длительность — из справочника, работник цену не подменяет */
async function loadServices(db: Db, ids: number[]) {
  if (!ids.length) return [];
  const { rows } = await db.query<{ id: number; name: string; price: number; duration_min: number }>(
    'SELECT id, name, price, duration_min FROM services WHERE id = ANY($1::int[]) AND is_active',
    [[...new Set(ids)]],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: Array<{ id: number; name: string; price: number; duration_min: number; qty: number }> = [];
  for (const id of ids) {
    const s = byId.get(id);
    if (!s) throw new HttpError(400, 'Услуга не найдена или скрыта', 'VALIDATION', 'serviceIds');
    const same = out.find((o) => o.id === id);
    if (same) same.qty += 1;
    else out.push({ ...s, qty: 1 });
  }
  return out;
}

async function replaceItems(db: Db, visitId: number, services: Awaited<ReturnType<typeof loadServices>>) {
  await db.query('DELETE FROM visit_items WHERE visit_id = $1', [visitId]);
  for (const s of services) {
    await db.query(
      `INSERT INTO visit_items (visit_id, service_id, name, price, qty, duration_min) VALUES ($1, $2, $3, $4, $5, $6)`,
      [visitId, s.id, s.name, s.price, s.qty, s.duration_min],
    );
  }
}

const durationOf = (services: Awaited<ReturnType<typeof loadServices>>) =>
  Math.max(15, services.reduce((sum, s) => sum + s.duration_min * s.qty, 0));

function isOverlap(err: unknown) {
  return (err as { code?: string }).code === '23P01';
}

async function visitView(db: Db, ids: number[] | null, where = '', params: unknown[] = []) {
  const { rows } = await db.query(
    `SELECT v.*, COALESCE(NULLIF(m.full_name, ''), m.username) AS master_name,
            COALESCE(c.name, NULLIF(v.customer_name, '')) AS customer_display, c.phone AS customer_phone,
            COALESCE((SELECT json_agg(json_build_object('id', i.id, 'serviceId', i.service_id, 'name', i.name, 'price', i.price,
                                     'qty', i.qty, 'durationMin', i.duration_min, 'commissionAmount', i.commission_amount) ORDER BY i.id)
                      FROM visit_items i WHERE i.visit_id = v.id), '[]') AS items,
            COALESCE((SELECT SUM(s.total) FROM sales s WHERE s.visit_id = v.id AND s.deleted_at IS NULL), 0)::bigint AS products_total
     FROM visits v
     LEFT JOIN users m ON m.id = v.master_id
     LEFT JOIN customers c ON c.id = v.customer_id
     WHERE ${ids ? 'v.id = ANY($1::int[])' : where}
     ORDER BY COALESCE(v.starts_at, v.queued_at, v.created_at), v.id`,
    ids ? [ids] : params,
  );
  return rows.map((r) => {
    const items = r.items as Array<{ price: number; qty: number; durationMin: number }>;
    const servicesAmount = items.reduce((s, i) => s + i.price * i.qty, 0);
    return {
      id: r.id as number,
      status: r.status as string,
      masterId: r.master_id as number | null,
      masterName: (r.master_name as string | null) ?? null,
      customerId: r.customer_id as number | null,
      customerName: (r.customer_display as string | null) ?? null,
      customerPhone: (r.customer_phone as string | null) ?? null,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      queuedAt: r.queued_at,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      note: r.note as string,
      items,
      durationMin: items.reduce((s, i) => s + i.durationMin * i.qty, 0),
      // Открытый визит — живые суммы; оплаченный — зафиксированные при оплате
      servicesAmount: r.status === 'done' ? (r.services_amount as number) : servicesAmount,
      productsAmount: r.status === 'done' ? (r.products_amount as number) : num(r.products_total),
      discountAmount: r.discount_amount as number,
      totalDue: r.total_due as number | null,
      paymentMethod: r.payment_method as string | null,
      commissionAmount: r.commission_amount as number,
      cancelReason: r.cancel_reason as string,
      createdAt: r.created_at,
    };
  });
}

async function one(db: Db, id: number) {
  return (await visitView(db, [id]))[0];
}

// День салона: записи на этот день + живая очередь + кто сейчас у мастеров и ждёт оплаты
salonRouter.get(
  '/visits',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    if (!canAll(user)) assertPerm(user, 'visits.own', 'Недостаточно прав для этого действия');
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : todayInClubTz();
    const params: unknown[] = [config.clubTimezone, date];
    let mine = '';
    if (!canAll(user)) {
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

salonRouter.get(
  '/visits/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const v = await one(pool, parseId(req.params.id));
    if (!v) throw new HttpError(404, 'Визит не найден');
    assertVisitAccess(req.user!, v.masterId, { allowUnassigned: v.status === 'waiting' });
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
  })
  .refine((d) => d.kind === 'queue' || (d.masterId && d.startsAt), { message: 'Для записи выберите мастера и время', path: ['startsAt'] });

// Записать к мастеру на время или поставить в живую очередь
salonRouter.post(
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
});

// Поменять услуги, мастера, время, клиента — пока визит не оплачен
salonRouter.put(
  '/visits/:id(\\d+)',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(updateSchema, req.body);
    const user = req.user!;
    await withTx(async (client) => {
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
    });
    res.json(await one(pool, id));
  }),
);

// Клиент сел к мастеру: из записи или из очереди. Мастер из очереди «к любому» берёт клиента себе
salonRouter.post(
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
salonRouter.post(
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
salonRouter.post(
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
salonRouter.post(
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
    });
    res.json(await one(pool, id));
  }),
);

/* ============================== Заработок мастеров ============================== */

// Сколько мастер заработал: процент от оплаченных услуг за период. Мастер видит только себя
salonRouter.get(
  '/earnings',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const all = can(user, 'reports.view') || canAll(user);
    if (!all) assertPerm(user, 'visits.own', 'Недостаточно прав для этого действия');
    const from = typeof req.query.from === 'string' ? req.query.from : null;
    const to = typeof req.query.to === 'string' ? req.query.to : null;
    const params: unknown[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const cond: string[] = [`v.status = 'done'`];
    // Период — дни клуба включительно (как в отчётах); без периода — сегодня
    const range = await clubDayRange(pool, from ?? todayInClubTz(), to ?? from ?? todayInClubTz());
    cond.push(`v.finished_at >= ${p(range.from)} AND v.finished_at < ${p(range.to)}`);
    if (!all) cond.push(`v.master_id = ${p(user.id)}`);
    const { rows } = await query(
      `SELECT v.master_id, COALESCE(NULLIF(m.full_name, ''), m.username) AS name,
              COUNT(*)::int AS visits, COALESCE(SUM(v.services_amount), 0)::bigint AS services,
              COALESCE(SUM(v.products_amount), 0)::bigint AS products,
              COALESCE(SUM(v.commission_amount), 0)::bigint AS commission
       FROM visits v LEFT JOIN users m ON m.id = v.master_id
       WHERE ${cond.join(' AND ')}
       GROUP BY v.master_id, m.full_name, m.username ORDER BY commission DESC`,
      params,
    );
    res.json(
      rows.map((r) => ({
        masterId: r.master_id,
        name: r.name,
        visits: r.visits,
        services: num(r.services),
        products: num(r.products),
        commission: num(r.commission),
      })),
    );
  }),
);
