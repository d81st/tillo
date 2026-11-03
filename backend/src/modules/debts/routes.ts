import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { MAX_SEARCH, likeContains } from '../../lib/like.js';
import { authRequired, isManager, requirePerm } from '../../middleware/auth.js';
import { requireModule } from '../../lib/modules.js';
import { audit } from '../../lib/audit.js';
import { withTx, num, setReason, type Db } from '../../lib/db.js';
import { getOpenShift, requireOpenShift } from '../../lib/shift.js';
import { customerRefSchema, resolveCustomer } from '../../lib/customers.js';
import { assertCanLend, creditHistory, defaultDueDate, effectiveLimit, resolveDueDate, type TrustStatus } from '../../lib/credit.js';
import { getSettings } from '../../lib/settings.js';
import { todayInClubTz } from '../../lib/clock.js';
import { config } from '../../config.js';
import { outstandingDebts } from '../reports/service.js';

export const debtsRouter = Router();
debtsRouter.use(authRequired, requireModule('debts'));

/** Долги с оплатами и остатком — подзапрос по payments агрегируется до JOIN */
const DEBT_ROWS = `
  SELECT d.*, COALESCE(p.paid, 0) AS paid,
         d.amount - d.written_off - COALESCE(p.paid, 0) AS remaining
  FROM debts d
  LEFT JOIN (SELECT debt_id, SUM(amount) AS paid FROM payments
             WHERE voided_at IS NULL AND debt_id IS NOT NULL GROUP BY debt_id) p ON p.debt_id = d.id
  WHERE d.voided_at IS NULL`;

// Должники: по клиентам, с KPI
debtsRouter.get(
  '/debtors',
  requirePerm('debts.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const status = req.query.status === 'closed' ? 'closed' : 'active';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'amount';
    const params: unknown[] = [];
    let search = '';
    if (q) {
      params.push(likeContains(q));
      const digits = q.slice(0, MAX_SEARCH).replace(/\D/g, '');
      search = `AND (LOWER(c.name) LIKE $1 ESCAPE '\\'${digits.length >= 3 ? ` OR c.phone LIKE $2` : ''})`;
      if (digits.length >= 3) params.push(`%${digits}%`);
    }
    const order =
      sort === 'age' ? 'oldest_at ASC' : sort === 'recent' ? 'last_at DESC' : sort === 'name' ? 'c.name ASC' : 'remaining DESC';
    const { rows } = await query(
      `SELECT c.id, c.name, c.phone,
              SUM(x.amount)::bigint AS amount, SUM(x.paid)::bigint AS paid,
              SUM(x.written_off)::bigint AS written_off, SUM(x.remaining)::bigint AS remaining,
              COUNT(*)::int AS debts_count,
              MIN(x.created_at) FILTER (WHERE x.remaining > 0) AS oldest_at,
              MAX(x.created_at) AS last_at,
              MIN(x.due_date) FILTER (WHERE x.remaining > 0) AS due_date,
              (ARRAY_AGG(COALESCE(NULLIF(u.full_name, ''), u.username) ORDER BY x.created_at DESC))[1] AS created_by,
              (SELECT COUNT(*)::int FROM payments p JOIN debts d2 ON d2.id = p.debt_id
                WHERE d2.customer_id = c.id AND p.voided_at IS NULL AND p.review_status IN ('pending', 'disputed')) AS unapproved
       FROM (${DEBT_ROWS}) x
       JOIN customers c ON c.id = x.customer_id
       LEFT JOIN users u ON u.id = x.created_by
       WHERE TRUE ${search}
       GROUP BY c.id, c.name, c.phone
       HAVING ${status === 'active' ? 'SUM(x.remaining) > 0' : 'SUM(x.remaining) <= 0'}
       ORDER BY ${order}
       LIMIT 300`,
      params,
    );
    const outstanding = await outstandingDebts(pool);
    const list = rows.map((r) => ({
      customerId: r.id,
      name: r.name,
      phone: r.phone,
      amount: num(r.amount),
      paid: num(r.paid),
      writtenOff: num(r.written_off),
      remaining: Math.max(0, num(r.remaining)),
      debtsCount: r.debts_count,
      oldestAt: r.oldest_at,
      lastAt: r.last_at,
      dueDate: r.due_date,
      createdBy: r.created_by,
      unapproved: r.unapproved,
    }));
    res.json({
      kpi: {
        activeTotal: outstanding.total,
        debtorsCount: outstanding.customers,
        avgDebt: outstanding.customers > 0 ? Math.round(outstanding.total / outstanding.customers) : 0,
      },
      rows: list,
    });
  }),
);

// Кредитная история клиента: журнал движений с остатком после каждого, цифры и подсказка статуса
debtsRouter.get(
  '/customers/:id(\\d+)',
  requirePerm('debts.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const c = await query(
      `SELECT c.id, c.name, c.phone, c.trust_status, c.credit_limit, c.consent_at,
              g.id AS g_id, g.name AS g_name, g.phone AS g_phone, g.trust_status AS g_status
       FROM customers c LEFT JOIN customers g ON g.id = c.guarantor_id WHERE c.id = $1`,
      [id],
    );
    const cust = c.rows[0];
    if (!cust) throw new HttpError(404, 'Клиент не найден');
    const ledger = await query(
      `SELECT l.id, l.kind, l.amount, l.reason, l.method, l.debt_id, l.payment_id, l.created_at,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name,
              d.source, d.session_id, d.sale_id, st.name AS station_name,
              p.voided_at AS payment_voided_at, sh.status AS payment_shift_status,
              p.review_status, p.review_note, p.reviewed_at,
              COALESCE(NULLIF(rv.full_name, ''), rv.username) AS reviewed_by_name
       FROM debt_ledger l
       LEFT JOIN users u ON u.id = l.created_by
       LEFT JOIN debts d ON d.id = l.debt_id
       LEFT JOIN sessions se ON se.id = d.session_id
       LEFT JOIN stations st ON st.id = se.station_id
       LEFT JOIN payments p ON p.id = l.payment_id
       LEFT JOIN shifts sh ON sh.id = p.shift_id
       LEFT JOIN users rv ON rv.id = p.reviewed_by
       WHERE l.customer_id = $1
       ORDER BY l.created_at, l.id`,
      [id],
    );
    const debts = await query(`SELECT x.id, x.remaining, x.created_at, x.due_date FROM (${DEBT_ROWS}) x WHERE x.customer_id = $1 ORDER BY x.created_at, x.id`, [id]);
    const remainingByDebt = new Map(debts.rows.map((d) => [d.id as number, num(d.remaining)]));
    const [credit, settings] = await Promise.all([creditHistory(pool, id), getSettings(pool)]);
    let balance = 0;
    const events = ledger.rows.map((l) => {
      balance += num(l.amount);
      const type = l.kind === 'charge' ? 'debt' : l.kind;
      const title =
        l.kind === 'charge'
          ? l.reason ||
            (l.source === 'session' ? `Сессия #${l.session_id}${l.station_name ? ` · ${l.station_name}` : ''}` : l.source === 'sale' ? `Бар, чек #${l.sale_id}` : 'Долг')
          : l.kind === 'payment'
            ? l.method === 'card' ? 'Оплата картой' : 'Оплата наличными'
            : l.kind === 'writeoff'
              ? `Списано: ${l.reason}`
              : l.reason || 'Исправление';
      return {
        id: Number(l.id),
        type,
        at: l.created_at,
        amount: num(l.amount),
        balance,
        title,
        user: l.user_name,
        debtId: l.debt_id,
        paymentId: l.payment_id ?? undefined,
        method: l.method ?? undefined,
        // Отменить можно только действующую, ещё не утверждённую оплату из несданной смены
        canVoid:
          l.kind === 'payment' && !l.payment_voided_at && l.review_status !== 'approved' && (!l.payment_shift_status || l.payment_shift_status === 'open'),
        review:
          l.kind === 'payment' && !l.payment_voided_at && l.review_status
            ? { status: l.review_status, note: l.review_note, at: l.reviewed_at, by: l.reviewed_by_name }
            : undefined,
        debtRemaining: l.kind === 'charge' ? (remainingByDebt.get(l.debt_id) ?? 0) : undefined,
      };
    });
    const oldestActive = debts.rows.find((d) => num(d.remaining) > 0);
    res.json({
      customer: {
        id: cust.id,
        name: cust.name,
        phone: cust.phone,
        trustStatus: cust.trust_status,
        personalLimit: cust.credit_limit === null ? null : num(cust.credit_limit),
        consentAt: cust.consent_at,
        guarantor: cust.g_id ? { id: cust.g_id, name: cust.g_name, phone: cust.g_phone, trustStatus: cust.g_status } : null,
      },
      limit: effectiveLimit(settings, cust as { trust_status: TrustStatus; credit_limit: string | null }),
      credit,
      total: ledger.rows.filter((l) => l.kind === 'charge').reduce((a, l) => a + num(l.amount), 0),
      paid: -ledger.rows.filter((l) => l.kind === 'payment').reduce((a, l) => a + num(l.amount), 0),
      writtenOff: -ledger.rows.filter((l) => l.kind === 'writeoff').reduce((a, l) => a + num(l.amount), 0),
      remaining: Math.max(0, credit.balance),
      oldestActiveAt: oldestActive?.created_at ?? null,
      dueDate: credit.nextDueDate,
      events,
    });
  }),
);

// Кому позвонить: срок возврата наступил или прошёл (у долга без срока — дата долга + срок клуба)
debtsRouter.get(
  '/calls',
  requirePerm('debts.manage', 'reports.view'),
  asyncHandler(async (_req, res) => {
    const s = await getSettings(pool);
    const { rows } = await query(
      `SELECT c.id, c.name, c.phone, c.trust_status,
              SUM(GREATEST(x.remaining, 0))::bigint AS balance,
              MIN(x.due) AS due,
              MAX($3::date - x.due)::int AS overdue_days,
              (SELECT MAX(p.created_at) FROM payments p JOIN debts d2 ON d2.id = p.debt_id
                WHERE d2.customer_id = c.id AND p.voided_at IS NULL) AS last_payment_at,
              (SELECT a.created_at FROM audit_log a
                WHERE a.action = 'debt.reminder' AND a.entity = 'customer' AND a.entity_id = c.id
                ORDER BY a.created_at DESC LIMIT 1) AS last_reminder_at,
              (SELECT a.new_value->>'outcome' FROM audit_log a
                WHERE a.action = 'debt.reminder' AND a.entity = 'customer' AND a.entity_id = c.id
                ORDER BY a.created_at DESC LIMIT 1) AS last_reminder_outcome,
              (SELECT a.new_value->>'promiseDate' FROM audit_log a
                WHERE a.action = 'debt.reminder' AND a.entity = 'customer' AND a.entity_id = c.id
                ORDER BY a.created_at DESC LIMIT 1) AS last_reminder_promise
       FROM (
         SELECT d.id, d.customer_id, COALESCE(d.due_date, (d.created_at AT TIME ZONE $1)::date + $2::int) AS due,
                d.amount - d.written_off - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.debt_id = d.id AND p.voided_at IS NULL), 0) AS remaining
         FROM debts d WHERE d.voided_at IS NULL
       ) x
       JOIN customers c ON c.id = x.customer_id
       WHERE x.remaining > 0
       GROUP BY c.id
       HAVING MIN(x.due) FILTER (WHERE x.remaining > 0) <= $3::date
       ORDER BY overdue_days DESC, balance DESC
       LIMIT 300`,
      [config.clubTimezone, s.debtTermDays, todayInClubTz()],
    );
    res.json({
      clubName: s.name,
      rows: rows.map((r) => ({
        customerId: r.id,
        name: r.name,
        phone: r.phone,
        trustStatus: r.trust_status,
        balance: num(r.balance),
        dueDate: r.due instanceof Date ? r.due.toISOString().slice(0, 10) : String(r.due).slice(0, 10),
        overdueDays: Math.max(0, r.overdue_days ?? 0),
        lastPaymentAt: r.last_payment_at,
        lastReminderAt: r.last_reminder_at,
        lastReminderOutcome: r.last_reminder_outcome,
        lastReminderPromiseDate: r.last_reminder_promise,
      })),
    });
  }),
);

// Отметка «напомнили» (звонок или SMS): видно в списке, когда напоминали в последний раз
debtsRouter.post(
  '/customers/:id(\\d+)/reminded',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { channel, outcome, promiseDate } = parseBody(
      z.object({
        channel: z.enum(['call', 'sms', 'other']).default('call'),
        outcome: z.enum(['no_answer', 'today', 'promised']).optional(),
        promiseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }),
      req.body ?? {},
    );
    if (outcome === 'promised' && !promiseDate) throw new HttpError(400, 'Укажите, к какой дате обещали вернуть', 'VALIDATION', 'promiseDate');
    if (promiseDate && promiseDate < todayInClubTz()) throw new HttpError(400, 'Дата обещания не может быть в прошлом', 'VALIDATION', 'promiseDate');
    const c = await query('SELECT id FROM customers WHERE id = $1', [id]);
    if (!c.rows[0]) throw new HttpError(404, 'Клиент не найден');
    await audit(pool, req.user!.id, 'debt.reminder', 'customer', id, null, { channel, outcome: outcome ?? null, promiseDate: promiseDate ?? null });
    res.json({ ok: true });
  }),
);

// Исправление ошибочного долга: только уменьшение, с причиной; в журнале — встречная запись
debtsRouter.post(
  '/:id(\\d+)/correct',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (!isManager(req.user)) throw new HttpError(403, 'Исправлять долг может только администратор или владелец', 'FORBIDDEN');
    const b = parseBody(
      z.object({
        amount: z.number().int().positive('Сумма должна быть больше нуля'),
        reason: z.string().trim().min(3, 'Укажите причину исправления').max(200),
      }),
      req.body,
    );
    const out = await withTx(async (client) => {
      const cur = await client.query(`SELECT x.* FROM (${DEBT_ROWS}) x WHERE x.id = $1`, [id]);
      const d = cur.rows[0];
      if (!d) throw new HttpError(404, 'Долг не найден');
      await client.query('SELECT id FROM debts WHERE id = $1 FOR UPDATE', [id]);
      const remaining = num(d.remaining);
      if (b.amount > remaining) throw new HttpError(400, `Можно уменьшить не больше остатка (${remaining})`, 'VALIDATION', 'amount');
      // Ошибку в только что записанном долге (сегодня, без оплат) исправляют свободно;
      // иначе уменьшение долга — то же списание и не больше лимита списаний сотрудника
      const createdToday = new Date(d.created_at).toLocaleDateString('sv-SE', { timeZone: config.clubTimezone }) === todayInClubTz();
      if (!(createdToday && num(d.paid) === 0 && num(d.written_off) === 0) && b.amount > req.user!.writeoffLimit) {
        throw new HttpError(403, `Уменьшить долг больше вашего лимита списания (${req.user!.writeoffLimit} сум) нельзя`, 'WRITEOFF_LIMIT', 'amount');
      }
      await setReason(client, b.reason);
      if (b.amount === num(d.amount)) await client.query('UPDATE debts SET voided_at = now() WHERE id = $1', [id]);
      else await client.query('UPDATE debts SET amount = amount - $1 WHERE id = $2', [b.amount, id]);
      await audit(client, req.user!.id, 'debt.correct', 'debt', id, { amount: num(d.amount), remaining }, { cut: b.amount }, b.reason);
      return { remaining: remaining - b.amount };
    });
    res.json(out);
  }),
);

// Новый долг вручную («под запись»)
debtsRouter.post(
  '/',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      customerRefSchema.extend({
        amount: z.number().int().positive('Сумма должна быть больше нуля'),
        reason: z.string().trim().max(200).optional().default(''),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        overrideReason: z.string().max(200).optional(),
      }),
      req.body,
    );
    const out = await withTx(async (client) => {
      const customerId = (await resolveCustomer(client, b))!;
      const credit = await assertCanLend(client, req.user!, customerId, b.amount, b.overrideReason);
      const shift = await getOpenShift(client);
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO debts (customer_id, amount, reason, due_date, source, shift_id, created_by)
         VALUES ($1, $2, $3, $4, 'manual', $5, $6) RETURNING id`,
        [customerId, b.amount, b.reason, resolveDueDate(req.user!, credit.termDays, b.dueDate), shift?.id ?? null, req.user!.id],
      );
      await audit(client, req.user!.id, 'debt.create', 'debt', rows[0].id, null, { customerId, amount: b.amount, reason: b.reason });
      return { id: rows[0].id, customerId };
    });
    res.status(201).json(out);
  }),
);

/** Активные долги клиента в порядке возраста (для погашения/списания по FIFO) */
async function lockActiveDebts(client: import('pg').PoolClient, customerId: number) {
  const { rows } = await client.query<{ id: number; remaining: string }>(
    `SELECT x.id, x.remaining FROM (${DEBT_ROWS}) x WHERE x.customer_id = $1 AND x.remaining > 0 ORDER BY x.created_at, x.id`,
    [customerId],
  );
  if (rows.length) await client.query('SELECT id FROM debts WHERE id = ANY($1::int[]) FOR UPDATE', [rows.map((r) => r.id)]);
  return rows.map((r) => ({ id: r.id, remaining: num(r.remaining) }));
}

// Приём оплаты долга: частично или полностью, метод обязателен (иначе кассы не сойдутся)
debtsRouter.post(
  '/customers/:id(\\d+)/pay',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const customerId = parseId(req.params.id);
    const b = parseBody(
      z.object({
        amount: z.number().int().positive('Сумма должна быть больше нуля'),
        method: z.enum(['cash', 'card'], { errorMap: () => ({ message: 'Выберите способ оплаты' }) }),
      }),
      req.body,
    );
    const out = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const debts = await lockActiveDebts(client, customerId);
      const totalRemaining = debts.reduce((s, d) => s + d.remaining, 0);
      if (totalRemaining <= 0) throw new HttpError(400, 'У клиента нет активных долгов');
      if (b.amount > totalRemaining) {
        throw new HttpError(400, `Сумма больше остатка (${totalRemaining})`, 'VALIDATION', 'amount');
      }
      let left = b.amount;
      for (const d of debts) {
        if (left <= 0) break;
        const part = Math.min(left, d.remaining);
        await client.query(
          `INSERT INTO payments (created_by, shift_id, method, amount, source, debt_id) VALUES ($1, $2, $3, $4, 'debt', $5)`,
          [req.user!.id, shift.id, b.method, part, d.id],
        );
        left -= part;
      }
      return { paid: b.amount, remaining: totalRemaining - b.amount, closed: totalRemaining - b.amount === 0 };
    });
    res.json(out);
  }),
);

// Списать долг (вместо удаления): остаётся в истории и аудите; лимит у сотрудника
debtsRouter.post(
  '/customers/:id(\\d+)/writeoff',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const customerId = parseId(req.params.id);
    const b = parseBody(
      z.object({ reason: z.string().trim().min(2, 'Укажите причину списания').max(200), amount: z.number().int().positive().optional() }),
      req.body,
    );
    const user = req.user!;
    const out = await withTx(async (client) => {
      const debts = await lockActiveDebts(client, customerId);
      const totalRemaining = debts.reduce((s, d) => s + d.remaining, 0);
      if (totalRemaining <= 0) throw new HttpError(400, 'У клиента нет активных долгов');
      const amount = Math.min(b.amount ?? totalRemaining, totalRemaining);
      if (amount > user.writeoffLimit) {
        throw new HttpError(403, `Ваш лимит списания — ${user.writeoffLimit} сум`, 'WRITEOFF_LIMIT');
      }
      let left = amount;
      for (const d of debts) {
        if (left <= 0) break;
        const part = Math.min(left, d.remaining);
        await client.query(
          `UPDATE debts SET written_off = written_off + $1, written_off_reason = $2, written_off_by = $3, written_off_at = now()
           WHERE id = $4`,
          [part, b.reason, user.id, d.id],
        );
        left -= part;
      }
      await audit(client, user.id, 'debt.writeoff', 'customer', customerId, { remaining: totalRemaining }, { writtenOff: amount }, b.reason);
      return { writtenOff: amount, remaining: totalRemaining - amount };
    });
    res.json(out);
  }),
);

// Отмена ошибочного погашения (в аудит)
debtsRouter.post(
  '/payments/:id(\\d+)/void',
  requirePerm('session.void'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : '';
    await withTx(async (client) => {
      const cur = await client.query(
        `SELECT p.amount, p.method, p.debt_id, sh.status AS shift_status FROM payments p
         LEFT JOIN shifts sh ON sh.id = p.shift_id
         WHERE p.id = $1 AND p.source = 'debt' AND p.voided_at IS NULL FOR UPDATE OF p`,
        [id],
      );
      if (!cur.rows[0]) throw new HttpError(404, 'Платёж не найден');
      if (cur.rows[0].shift_status && cur.rows[0].shift_status !== 'open') {
        throw new HttpError(400, 'Платёж уже вошёл в сданную смену');
      }
      await setReason(client, reason ? `Оплата отменена: ${reason}` : 'Оплата отменена');
      await client.query('UPDATE payments SET voided_at = now() WHERE id = $1', [id]);
      await audit(client, req.user!.id, 'debt.payment_void', 'payment', id, { amount: num(cur.rows[0].amount), method: cur.rows[0].method }, null, reason);
    });
    res.json({ ok: true });
  }),
);

// ---------- Утверждение погашений владельцем («четыре глаза») ----------
// Кассир принял оплату долга — владелец сверяет кассу и карту и утверждает. Утверждённое окончательно.
debtsRouter.get(
  '/approvals',
  requirePerm('debts.approve', 'reports.view'),
  asyncHandler(async (req, res) => {
    const status = req.query.status === 'approved' ? 'approved' : 'open';
    const { rows } = await query(
      `SELECT p.id, p.created_at, p.created_by, p.amount, p.method, p.shift_id, p.review_status, p.review_note, p.reviewed_at,
              c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS received_by,
              COALESCE(NULLIF(rv.full_name, ''), rv.username) AS reviewed_by
       FROM payments p
       JOIN debts d ON d.id = p.debt_id
       JOIN customers c ON c.id = d.customer_id
       LEFT JOIN users u ON u.id = p.created_by
       LEFT JOIN users rv ON rv.id = p.reviewed_by
       WHERE p.source = 'debt' AND p.voided_at IS NULL
         AND ${status === 'open' ? `p.review_status IN ('pending', 'disputed')` : `p.review_status = 'approved' AND p.reviewed_at > now() - interval '30 days'`}
       ORDER BY p.created_at ${status === 'open' ? 'ASC' : 'DESC'}
       LIMIT 500`,
    );
    res.json({
      rows: rows.map((r) => ({
        paymentId: r.id,
        at: r.created_at,
        amount: num(r.amount),
        method: r.method,
        shiftId: r.shift_id,
        status: r.review_status,
        note: r.review_note,
        reviewedAt: r.reviewed_at,
        reviewedBy: r.reviewed_by,
        customerId: r.customer_id,
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        receivedBy: r.received_by,
        receivedById: r.created_by,
      })),
    });
  }),
);

/** «Четыре глаза»: кто принял деньги, тот их не утверждает — проверяет другой человек */
async function assertNotOwnPayments(db: Db, userId: number, paymentIds: number[]) {
  const own = await db.query(`SELECT 1 FROM payments WHERE id = ANY($1::int[]) AND created_by = $2 LIMIT 1`, [paymentIds, userId]);
  if (own.rowCount) {
    throw new HttpError(403, 'Своё погашение утверждает другой человек — тот, кто сверяет кассу', 'OWN_PAYMENT');
  }
}

debtsRouter.post(
  '/approvals/approve',
  requirePerm('debts.approve'),
  asyncHandler(async (req, res) => {
    const { paymentIds } = parseBody(z.object({ paymentIds: z.array(z.number().int().positive()).min(1).max(500) }), req.body);
    const out = await withTx(async (client) => {
      await assertNotOwnPayments(client, req.user!.id, paymentIds);
      const { rows } = await client.query<{ id: number; amount: string; method: string }>(
        `UPDATE payments SET review_status = 'approved', reviewed_by = $1, reviewed_at = now()
         WHERE id = ANY($2::int[]) AND source = 'debt' AND voided_at IS NULL AND review_status IN ('pending', 'disputed')
         RETURNING id, amount, method`,
        [req.user!.id, paymentIds],
      );
      const total = rows.reduce((a, r) => a + num(r.amount), 0);
      const cash = rows.filter((r) => r.method === 'cash').reduce((a, r) => a + num(r.amount), 0);
      if (rows.length) {
        await audit(client, req.user!.id, 'debt.payment_approve', 'payment', rows.length === 1 ? rows[0].id : null, null, {
          count: rows.length,
          total,
          cash,
          card: total - cash,
          paymentIds: rows.map((r) => r.id),
        });
      }
      return { approved: rows.length, total };
    });
    res.json(out);
  }),
);

debtsRouter.post(
  '/approvals/:id(\\d+)/dispute',
  requirePerm('debts.approve'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { note } = parseBody(z.object({ note: z.string().trim().min(3, 'Опишите, что не сходится').max(300) }), req.body);
    await withTx(async (client) => {
      await assertNotOwnPayments(client, req.user!.id, [id]);
      const r = await client.query(
        `UPDATE payments SET review_status = 'disputed', reviewed_by = $1, reviewed_at = now(), review_note = $2
         WHERE id = $3 AND source = 'debt' AND voided_at IS NULL AND review_status IN ('pending', 'disputed')`,
        [req.user!.id, note, id],
      );
      if (!r.rowCount) throw new HttpError(404, 'Погашение не найдено или уже утверждено');
      await audit(client, req.user!.id, 'debt.payment_dispute', 'payment', id, null, null, note);
    });
    res.json({ ok: true });
  }),
);
