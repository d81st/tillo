import { asSystem, pool, query } from '../../db/pool.js';
import { groupShare, groupTrust, syncTrust } from '../lib/groups.js';
import { HttpError } from '../../middleware/errors.js';
import { MAX_SEARCH, likeContains } from '../lib/like.js';
import { audit } from '../lib/audit.js';
import { num } from '../lib/db.js';
import { normalizePhone } from '../lib/phone.js';
import { creditHistory, effectiveLimit, type TrustStatus } from '../lib/credit.js';
import { getSettings } from '../lib/settings.js';
import { assertPerm, isManager, type AuthUser } from '../../middleware/auth.js';
import type { CustomerInput, CustomerUpdateInput } from './customers.schema.js';
import type { Customer } from './customers.types.js';

/** Остаток долга по клиентам (подзапрос без размножения строк) */
const CUSTOMER_DEBT_SQL = `
  SELECT d.customer_id,
         SUM(d.amount - d.written_off - COALESCE(p.paid, 0)) AS remaining
  FROM debts d
  LEFT JOIN (SELECT debt_id, SUM(amount) AS paid FROM payments
             WHERE voided_at IS NULL AND debt_id IS NOT NULL GROUP BY debt_id) p ON p.debt_id = d.id
  WHERE d.voided_at IS NULL
  GROUP BY d.customer_id`;

function view(r: Record<string, unknown>): Customer {
  return {
    id: r.id as number,
    name: r.name as string,
    phone: r.phone as string,
    note: r.note as string,
    defaultDiscountPct: r.default_discount_pct as number,
    isActive: r.is_active as boolean,
    createdAt: r.created_at as Date,
    debt: Math.max(0, num(r.remaining)),
    trustStatus: r.trust_status as TrustStatus,
    personalLimit: r.credit_limit === null || r.credit_limit === undefined ? null : num(r.credit_limit),
    guarantorId: (r.guarantor_id as number | null) ?? null,
    consentAt: (r.consent_at as Date | null) ?? null,
    visits: r.visits === undefined ? undefined : Number(r.visits),
    lastVisit: (r.last_visit as Date | null) ?? null,
  };
}

// Поиск/список клиентов (автокомплит по имени и телефону)

/** Поиск и список клиентов: по имени и телефону, недавние сверху */
export async function listCustomers(q: string, limit: number): Promise<Customer[]> {
  const params: unknown[] = [];
  let where = 'c.is_active';
  if (q) {
    params.push(likeContains(q));
    const digits = q.slice(0, MAX_SEARCH).replace(/\D/g, '');
    where += ` AND (LOWER(c.name) LIKE $1 ESCAPE '\\'${digits.length >= 3 ? ` OR c.phone LIKE $2` : ''})`;
    if (digits.length >= 3) params.push(`%${digits}%`);
  }
  params.push(limit);
  const { rows } = await query(
    `SELECT c.*, COALESCE(dd.remaining, 0) AS remaining, COALESCE(v.visits, 0) AS visits, v.last_visit
     FROM customers c
     LEFT JOIN (${CUSTOMER_DEBT_SQL}) dd ON dd.customer_id = c.id
     LEFT JOIN (SELECT customer_id, COUNT(*) AS visits, MAX(started_at) AS last_visit
                FROM sessions WHERE customer_id IS NOT NULL AND status = 'closed' GROUP BY customer_id) v
           ON v.customer_id = c.id
     WHERE ${where}
     ORDER BY v.last_visit DESC NULLS LAST, c.name
     LIMIT $${params.length}`,
    params,
  );
  const own = rows.map(view);
  // Общие клиенты группы: тот же поиск в других бизнесах группы — тех, кого здесь ещё нет (по телефону)
  const g = q ? await groupShare(pool, 'customers') : null;
  if (!g) return own;
  const me = (await query<{ id: number }>('SELECT app_business_id() AS id')).rows[0].id;
  return [...own, ...(await groupCandidates(g, me, q))];
}

/** Клиенты других бизнесов группы по поиску: только имя, телефон и статус — без долгов и истории того бизнеса */
async function groupCandidates(groupId: number, businessId: number, q: string): Promise<Customer[]> {
  const digits = q.slice(0, MAX_SEARCH).replace(/[^0-9]/g, '');
  const params: unknown[] = [groupId, businessId, likeContains(q)];
  if (digits.length >= 3) params.push(`%${digits}%`);
  const { rows } = await asSystem(() =>
    query<{ id: number; name: string; phone: string; trust_status: TrustStatus; business: string }>(
      `SELECT DISTINCT ON (c.phone) c.id, c.name, c.phone, c.trust_status, b.name AS business
       FROM customers c JOIN businesses b ON b.id = c.business_id
       WHERE b.group_id = $1 AND c.business_id <> $2 AND c.is_active AND c.phone <> ''
         AND NOT EXISTS (SELECT 1 FROM customers m WHERE m.business_id = $2 AND m.phone = c.phone)
         AND (LOWER(c.name) LIKE $3 ESCAPE '\\'${digits.length >= 3 ? ' OR c.phone LIKE $4' : ''})
       ORDER BY c.phone, c.id LIMIT 10`,
      params,
    ),
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    note: '',
    defaultDiscountPct: 0,
    isActive: true,
    createdAt: null,
    debt: 0,
    trustStatus: r.trust_status,
    personalLimit: null,
    guarantorId: null,
    consentAt: null,
    /** Клиент другого бизнеса группы: при выборе касса заведёт его карточку здесь */
    fromGroup: r.business,
  }));
}

/**
 * Касса выбрала клиента из другого бизнеса группы — заводим его карточку в этом бизнесе (или находим по телефону).
 * Переносятся только имя, телефон и стоп-лист; долги, лимит и скидка у каждого бизнеса свои.
 */
export async function adoptCustomer(foreignId: number, user: AuthUser) {
  const g = await groupShare(pool, 'customers');
  if (!g) throw new HttpError(403, 'Общие клиенты в группе не включены', 'FORBIDDEN');
  const { rows } = await asSystem(() =>
    query<{ name: string; phone: string; trust_status: string }>(
      `SELECT c.name, c.phone, c.trust_status FROM customers c JOIN businesses b ON b.id = c.business_id
       WHERE c.id = $1 AND b.group_id = $2 AND c.phone <> ''`,
      [foreignId, g],
    ),
  );
  const f = rows[0];
  if (!f) throw new HttpError(404, 'Клиент не найден', 'NOT_FOUND');
  const mine = await query<{ id: number }>('SELECT id FROM customers WHERE phone = $1 ORDER BY id LIMIT 1', [f.phone]);
  if (mine.rows[0]) return { id: mine.rows[0].id };
  const trust = (await groupTrust(g, f.phone)) ?? f.trust_status;
  const ins = await query<{ id: number }>('INSERT INTO customers (name, phone, trust_status) VALUES ($1, $2, $3) RETURNING id', [f.name, f.phone, trust]);
  await audit(pool, user.id, 'customer.adopt', 'customer', ins.rows[0].id, null, { name: f.name, phone: f.phone, fromCustomerId: foreignId });
  return { id: ins.rows[0].id };
}

/** Карточка клиента: долг, лимит, история долга, поручитель, последние визиты */
export async function getCustomerCard(id: number) {
  const { rows } = await query(
    `SELECT c.*, COALESCE(dd.remaining, 0) AS remaining FROM customers c
     LEFT JOIN (${CUSTOMER_DEBT_SQL}) dd ON dd.customer_id = c.id WHERE c.id = $1`,
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Клиент не найден');
  const [credit, settings] = await Promise.all([creditHistory(pool, id), getSettings(pool)]);
  const guarantor = rows[0].guarantor_id
    ? (await query<{ id: number; name: string; phone: string; trust_status: TrustStatus }>('SELECT id, name, phone, trust_status FROM customers WHERE id = $1', [rows[0].guarantor_id])).rows[0]
    : null;
  const sessions = await query<{ id: number; started_at: Date; ended_at: Date | null; minutes: number; total: string; payment_method: string; station_name: string }>(
    `SELECT se.id, se.started_at, se.ended_at, se.minutes, COALESCE(se.total_due, se.amount_final) AS total,
            se.payment_method, st.name AS station_name
     FROM sessions se JOIN stations st ON st.id = se.station_id
     WHERE se.customer_id = $1 AND se.status = 'closed'
     ORDER BY se.started_at DESC LIMIT 20`,
    [id],
  );
  return ({
    ...view(rows[0]),
    limit: effectiveLimit(settings, rows[0] as { trust_status: TrustStatus; credit_limit: string | null }),
    credit,
    guarantor: guarantor ? { id: guarantor.id, name: guarantor.name, phone: guarantor.phone, trustStatus: guarantor.trust_status } : null,
    sessions: sessions.rows.map((s) => ({
      id: s.id,
      startedAt: s.started_at,
      endedAt: s.ended_at,
      minutes: s.minutes,
      total: num(s.total),
      paymentMethod: s.payment_method,
      stationName: s.station_name,
    })),
  });
}

async function checkGuarantor(guarantorId: number | null | undefined, selfId: number | null) {
  if (!guarantorId) return;
  if (guarantorId === selfId) throw new HttpError(400, 'Клиент не может быть поручителем сам себе', 'VALIDATION', 'guarantorId');
  const g = await query('SELECT id FROM customers WHERE id = $1', [guarantorId]);
  if (!g.rows[0]) throw new HttpError(400, 'Поручитель не найден среди клиентов клуба', 'VALIDATION', 'guarantorId');
}

export async function createCustomer(b: CustomerInput, user: AuthUser) {
  if (b.defaultDiscountPct > 0) assertPerm(user, 'discount.apply', 'Нет права назначать скидку');
  const phone = normalizePhone(b.phone);
  if (phone) {
    const dup = await query('SELECT id, name FROM customers WHERE phone = $1', [phone]);
    if (dup.rows[0]) throw new HttpError(409, `Телефон уже у клиента «${dup.rows[0].name}»`, 'DUPLICATE', 'phone');
  }
  await checkGuarantor(b.guarantorId, null);
  // Стоп-лист общий в группе: человек с этим телефоном уже в стоп-листе соседа — сразу и здесь
  const g = phone ? await groupShare(pool, 'customers') : null;
  const trust = g ? await groupTrust(g, phone) : null;
  const { rows } = await query<{ id: number }>(
    `INSERT INTO customers (name, phone, note, default_discount_pct, guarantor_id, consent_at, consent_by, trust_status)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN now() END, CASE WHEN $6 THEN $7::int END, COALESCE($8, 'normal')) RETURNING id`,
    [b.name, phone, b.note, b.defaultDiscountPct, b.guarantorId ?? null, !!b.consent, user.id, trust],
  );
  return ({ id: rows[0].id });
}

export async function updateCustomer(id: number, b: CustomerUpdateInput, user: AuthUser) {
  const old = await query(
    'SELECT name, phone, default_discount_pct, is_active, trust_status, credit_limit, guarantor_id, consent_at FROM customers WHERE id = $1',
    [id],
  );
  if (!old.rows[0]) throw new HttpError(404, 'Клиент не найден');
  const o = old.rows[0];
  const statusChanged = b.trustStatus !== undefined && b.trustStatus !== o.trust_status;
  const limitChanged = b.personalLimit !== undefined && (b.personalLimit === null ? o.credit_limit !== null : num(o.credit_limit) !== b.personalLimit || o.credit_limit === null);
  // Доверие клиенту решает только администратор или владелец — с причиной, в аудит
  if ((statusChanged || limitChanged) && !isManager(user)) {
    throw new HttpError(403, 'Статус и лимит клиента меняет только администратор или владелец', 'FORBIDDEN', 'trustStatus');
  }
  if (statusChanged && b.statusReason.length < 3) {
    throw new HttpError(400, 'Укажите причину смены статуса', 'VALIDATION', 'statusReason');
  }
  await checkGuarantor(b.guarantorId, id);
  if (b.defaultDiscountPct !== old.rows[0].default_discount_pct) {
    assertPerm(user, 'discount.apply', 'Нет права назначать скидку');
  }
  const phone = normalizePhone(b.phone);
  if (phone) {
    const dup = await query('SELECT id, name FROM customers WHERE phone = $1 AND id <> $2', [phone, id]);
    if (dup.rows[0]) throw new HttpError(409, `Телефон уже у клиента «${dup.rows[0].name}»`, 'DUPLICATE', 'phone');
  }
  await query(
    `UPDATE customers SET name = $1, phone = $2, note = $3, default_discount_pct = $4, is_active = $5,
            trust_status = $6, credit_limit = $7, guarantor_id = $8,
            consent_at = CASE WHEN $9::boolean IS NULL THEN consent_at WHEN $9 THEN COALESCE(consent_at, now()) END,
            consent_by = CASE WHEN $9::boolean IS NULL THEN consent_by WHEN $9 THEN COALESCE(consent_by, $10::int) END
     WHERE id = $11`,
    [
      b.name,
      phone,
      b.note,
      b.defaultDiscountPct,
      b.isActive,
      b.trustStatus ?? o.trust_status,
      b.personalLimit === undefined ? o.credit_limit : b.personalLimit,
      b.guarantorId === undefined ? o.guarantor_id : b.guarantorId,
      b.consent === undefined ? null : b.consent,
      user.id,
      id,
    ],
  );
  // Стоп-лист общий в группе: тот же телефон в других бизнесах группы получает тот же статус
  if (statusChanged && phone) {
    const g = await groupShare(pool, 'customers');
    if (g) await syncTrust(g, phone, b.trustStatus!);
  }
  if (statusChanged || limitChanged) {
    await audit(
      pool,
      user.id,
      'customer.trust_change',
      'customer',
      id,
      { trustStatus: o.trust_status, personalLimit: o.credit_limit === null ? null : num(o.credit_limit) },
      { trustStatus: b.trustStatus ?? o.trust_status, personalLimit: b.personalLimit === undefined ? o.credit_limit : b.personalLimit },
      b.statusReason,
    );
  }
  await audit(pool, user.id, 'customer.update', 'customer', id, o, { ...b, phone });
  return ({ ok: true });
}
