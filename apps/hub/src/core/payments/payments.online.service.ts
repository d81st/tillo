import { asSystem, pool, query, withBusinessContext } from '../../db/pool.js';
import { num, withTx, type Db } from '../lib/db.js';
import { audit } from '../lib/audit.js';
import { onlineUsed } from '../lib/settlement.js';
import { getOpenShift } from '../lib/shift.js';
import { randomToken } from '../lib/secrets.js';
import { HttpError } from '../../middleware/errors.js';
import { changed } from '../live/index.js';
import { can, type AuthUser } from '../../middleware/auth.js';
import { integrationByHook, loadIntegration, TEST_ONLINE_HOURS } from './payments.integrations.service.js';
import { onlineProvider, type NotificationReply, type OnlineStore, type StoredOnline } from './payments.providers.js';
import type { CreateOnlineInput } from './payments.schema.js';
import type { OnlinePaymentView, OnlineStatus } from './payments.types.js';

/**
 * Онлайн-оплата по QR: кассир показывает гостю QR на сумму счёта, гость платит в приложении банка,
 * провайдер сообщает серверу — заявка становится «оплачено». Дальше кассир проводит её частью расчёта
 * (метод online), как карту: так любая касса (сессия, бар, кафе, салон, гостиница) принимает онлайн без своих правок.
 */

interface OnlineRow {
  id: number;
  provider: string;
  status: OnlineStatus;
  amount: string;
  description: string;
  pay_url: string;
  created_at: Date;
  expires_at: Date | null;
  paid_at: Date | null;
  payment_id: number | null;
  voided: boolean;
  created_by_name: string;
  created_by: number | null;
}

const VIEW_SQL = `SELECT o.id, o.provider, o.status, o.amount, o.description, o.pay_url, o.created_at, o.expires_at, o.paid_at, o.payment_id,
                         o.created_by, (p.voided_at IS NOT NULL) AS voided, COALESCE(u.full_name, u.username, '') AS created_by_name
                  FROM online_payments o
                  LEFT JOIN payments p ON p.id = o.payment_id
                  LEFT JOIN users u ON u.id = o.created_by`;

function toView(r: OnlineRow): OnlinePaymentView {
  return {
    id: r.id,
    provider: r.provider,
    test: onlineProvider(r.provider)?.test ?? false,
    status: r.status,
    amount: num(r.amount),
    description: r.description,
    payUrl: r.pay_url,
    createdAt: r.created_at.toISOString(),
    expiresAt: r.expires_at?.toISOString() ?? null,
    paidAt: r.paid_at?.toISOString() ?? null,
    used: r.payment_id !== null,
    voided: r.payment_id !== null && r.voided,
    createdBy: r.created_by_name,
  };
}

/** Срок ссылки вышел, а оплаты нет — заявка больше не ждёт (оплату, если всё же придёт, примем) */
async function expireStale(db: Db, id?: number) {
  await db.query(
    `UPDATE online_payments SET status = 'expired' WHERE status = 'pending' AND expires_at < now() ${id ? 'AND id = $1' : 'AND business_id = app_business_id()'}`,
    id ? [id] : [],
  );
}

async function viewById(db: Db, id: number): Promise<OnlinePaymentView> {
  const { rows } = await db.query<OnlineRow>(`${VIEW_SQL} WHERE o.id = $1 AND o.business_id = app_business_id()`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Онлайн-оплата не найдена', 'NOT_FOUND');
  return toView(rows[0]);
}

/** Включена ли онлайн-оплата — окну оплаты, чтобы показать «QR» */
export async function onlineConfig(): Promise<{ on: boolean; provider: string; title: string; test: boolean }> {
  const { rows } = await query<{ provider: string; updated_at: Date }>(
    `SELECT provider, updated_at FROM integrations WHERE business_id = app_business_id() AND kind = 'online' AND is_active`,
  );
  const found = rows[0] ? onlineProvider(rows[0].provider) : null;
  // Тестовая оплата — только сутки после сохранения (как в loadIntegration)
  const prov = found?.test && rows[0].updated_at.getTime() + TEST_ONLINE_HOURS * 3_600_000 <= Date.now() ? null : found;
  if (!prov?.ready) return { on: false, provider: '', title: '', test: false };
  return { on: true, provider: prov.id, title: prov.title, test: prov.test };
}

export async function createOnlinePayment(b: CreateOnlineInput, user: AuthUser, origin: string): Promise<OnlinePaymentView> {
  return createOnlineInvoice(b, user.id, origin);
}

/**
 * Заявка на оплату без сотрудника сайта — её создаёт другая часть системы от имени бизнеса
 * (касса ПК-зала просит ссылку для пополнения баланса гостя). createdBy = null.
 */
export async function createOnlineInvoice(b: CreateOnlineInput, createdBy: number | null, origin: string): Promise<OnlinePaymentView> {
  return withTx(async (client) => {
    const integ = await loadIntegration(client, 'online');
    const prov = integ?.isActive ? onlineProvider(integ.provider) : null;
    if (!integ || !prov?.ready) throw new HttpError(400, 'Онлайн-оплата не подключена — настройки → «Оплата и чеки»', 'ONLINE_OFF');
    const shift = await getOpenShift(client);
    const publicToken = randomToken(18);
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO online_payments (provider, amount, purpose, description, public_token, created_by, shift_id, expires_at, ref_type, sale_id, ref_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(mins => $8), $9, $10, $11) RETURNING id`,
      [prov.id, b.amount, b.purpose, b.description, publicToken, createdBy, shift?.id ?? null, prov.ttlMinutes, b.ref?.type ?? null, b.saleId ?? null, b.ref?.id ?? null],
    );
    const id = rows[0].id;
    const inv = await prov.createInvoice({ id, amount: b.amount, description: b.description, publicToken, settings: integ.settings, secrets: integ.secrets, origin });
    await client.query('UPDATE online_payments SET external_id = $2, pay_url = $3 WHERE id = $1', [id, inv.externalId, inv.payUrl]);
    return viewById(client, id);
  });
}

export async function getOnlinePayment(id: number): Promise<OnlinePaymentView> {
  return withTx(async (client) => {
    await expireStale(client, id);
    return viewById(client, id);
  });
}

/** Гость передумал или сумма изменилась: заявка больше не ждёт оплату */
export async function cancelOnlinePayment(id: number, user: AuthUser): Promise<OnlinePaymentView> {
  return withTx(async (client) => {
    const { rows } = await client.query<{ status: string; created_by: number | null }>(
      'SELECT status, created_by FROM online_payments WHERE id = $1 AND business_id = app_business_id() FOR UPDATE',
      [id],
    );
    const op = rows[0];
    if (!op) throw new HttpError(404, 'Онлайн-оплата не найдена', 'NOT_FOUND');
    if (op.created_by !== user.id && !can(user, 'settings.manage')) throw new HttpError(403, 'Отменить может тот, кто создал, или администратор', 'FORBIDDEN');
    if (op.status === 'paid') throw new HttpError(409, 'Уже оплачено — проведите оплату или верните деньги гостю', 'ONLINE_PAID');
    if (op.status === 'pending') {
      await client.query(`UPDATE online_payments SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [id]);
    }
    return viewById(client, id);
  });
}

/**
 * Гостю вернули деньги (в кабинете провайдера или наличными): оплаченная, но не проведённая заявка закрыта. Payme о возврате сообщает
 * сам — остальных отмечает человек, иначе «не проведено» висело бы вечно, и настоящая потеря в нём не видна.
 */
export async function markOnlineRefunded(id: number, note: string, user: AuthUser): Promise<OnlinePaymentView> {
  return withTx(async (client) => {
    const o = await storeFor(client).byId(id);
    if (!o) throw new HttpError(404, 'Онлайн-оплата не найдена', 'NOT_FOUND');
    if (o.status !== 'paid') throw new HttpError(409, 'Эта оплата не пришла — возвращать нечего', 'ONLINE_NOT_PAID');
    if (await storeFor(client).bound(id)) throw new HttpError(409, 'Оплата проведена в расчёте: сначала отмените её там или оформите возврат', 'ONLINE_USED');
    await storeFor(client).markCancelled(id, `Деньги вернули гостю${note ? `: ${note}` : ''}`);
    await audit(client, user.id, 'online.refunded', 'online_payment', id, { amount: o.amount }, null, note);
    return viewById(client, id);
  });
}

/** Последние заявки; «не проведённые» — оплачены, но не попали в расчёт (или чек потом удалили) */
export async function listOnlinePayments(state: 'all' | 'unused'): Promise<OnlinePaymentView[]> {
  return withTx(async (client) => {
    await expireStale(client);
    const { rows } = await client.query<OnlineRow>(
      `${VIEW_SQL} WHERE o.business_id = app_business_id()
       ${
         // Пополнения баланса ПК-зала «проводит» касса зала, а не кассир сайта — в «не проведённых» им не место
         state === 'unused'
           ? `AND o.status = 'paid' AND (o.payment_id IS NULL OR p.voided_at IS NOT NULL)
              AND NOT EXISTS (SELECT 1 FROM pc_online_topups t WHERE t.online_payment_id = o.id)`
           : ''
       }
       ORDER BY o.id DESC LIMIT 50`,
    );
    return rows.map(toView);
  });
}

// ── Провайдер сообщает о платеже ──────────────────────────────────────────────

interface StoredRow {
  id: number;
  status: string;
  amount: string;
  external_id: string;
  provider_data: Record<string, unknown>;
  created_at: Date;
  expires_at: Date | null;
}
const STORED = 'id, status, amount, external_id, provider_data, created_at, expires_at';
const stored = (r: StoredRow): StoredOnline => ({ id: r.id, status: r.status, amount: num(r.amount), externalId: r.external_id, providerData: r.provider_data ?? {}, createdAt: r.created_at, expiresAt: r.expires_at });

function storeFor(db: Db): OnlineStore {
  const pick = async (where: string, v: unknown): Promise<StoredOnline | null> => {
    const { rows } = await db.query<StoredRow>(`SELECT ${STORED} FROM online_payments WHERE business_id = app_business_id() AND ${where} FOR UPDATE`, [v]);
    return rows[0] ? stored(rows[0]) : null;
  };
  return {
    // Заявка уже под замком (byId, byExternal) — новых расчётов с ней не появится
    async bound(id) {
      if (await onlineUsed(db, id)) return true;
      return (await db.query('SELECT 1 FROM pc_online_topups WHERE online_payment_id = $1', [id])).rows.length > 0;
    },
    byId: (id) => pick('id = $1', id),
    byExternal: (externalId) => pick('external_id = $1', externalId),
    async update(id, patch) {
      await db.query(
        `UPDATE online_payments SET external_id = COALESCE($2, external_id), provider_data = provider_data || $3::jsonb WHERE id = $1`,
        [id, patch.externalId ?? null, JSON.stringify(patch.providerData ?? {})],
      );
    },
    async markPaid(id, providerData) {
      // Деньги пришли — принимаем, даже если ссылка уже истекла: гость заплатил на самом деле
      const { rows } = await db.query<{ business_id: number }>(
        `UPDATE online_payments SET status = 'paid', paid_at = COALESCE(paid_at, now()), error = '', provider_data = provider_data || $2::jsonb
         WHERE id = $1 AND status IN ('pending', 'expired', 'paid') RETURNING business_id`,
        [id, JSON.stringify(providerData ?? {})],
      );
      // Об оплате сообщает провайдер, без входа сотрудника: касса с открытым QR и «Оплата и чеки» узнают сразу
      if (rows[0]) changed('online-payments', rows[0].business_id);
      return !!rows[0];
    },
    async statement(from, to) {
      const { rows } = await db.query<StoredRow>(
        `SELECT ${STORED} FROM online_payments
         WHERE business_id = app_business_id() AND provider = 'payme' AND (provider_data->>'create_time')::bigint BETWEEN $1 AND $2
         ORDER BY (provider_data->>'create_time')::bigint`,
        [from, to],
      );
      return rows.map(stored);
    },
    async markCancelled(id, reason, providerData) {
      const { rows } = await db.query<{ business_id: number }>(
        `UPDATE online_payments SET status = 'cancelled', cancelled_at = now(), error = $2, provider_data = provider_data || $3::jsonb WHERE id = $1 RETURNING business_id`,
        [id, reason.slice(0, 300), JSON.stringify(providerData ?? {})],
      );
      if (rows[0]) changed('online-payments', rows[0].business_id);
    },
  };
}

export async function handleNotification(provider: string, hookToken: string, body: unknown, headers: Record<string, string | undefined>): Promise<NotificationReply> {
  const integ = await integrationByHook(hookToken);
  if (!integ || integ.kind !== 'online' || integ.provider !== provider) throw new HttpError(404, 'Не найдено', 'NOT_FOUND');
  const prov = onlineProvider(provider);
  if (!prov?.ready || !prov.notify) throw new HttpError(501, 'Провайдер ещё не подключён', 'NOT_CONNECTED');
  const notify = prov.notify;
  return withBusinessContext(integ.businessId, () =>
    withTx((client) => notify({ body, headers, settings: integ.settings, secrets: integ.secrets, store: storeFor(client) })),
  );
}

// ── Тестовый провайдер: страница «банка» ──────────────────────────────────────

interface TestRow {
  business_id: number;
  id: number;
  status: OnlineStatus;
  amount: string;
  description: string;
  expires_at: Date | null;
  business: string;
}

async function testRow(token: string, lock = false): Promise<TestRow> {
  const { rows } = await query<TestRow>(
    `SELECT o.id, o.business_id, o.status, o.amount, o.description, o.expires_at, b.name AS business
     FROM online_payments o JOIN businesses b ON b.id = o.business_id
     WHERE o.public_token = $1 AND o.provider = 'test' ${lock ? 'FOR UPDATE OF o' : ''}`,
    [token],
  );
  if (!rows[0]) throw new HttpError(404, 'Ссылка на оплату не найдена', 'NOT_FOUND');
  return rows[0];
}

const testView = (r: TestRow) => ({ amount: num(r.amount), description: r.description, business: r.business, status: r.status, expiresAt: r.expires_at?.toISOString() ?? null, test: true });

export async function testPaymentPage(token: string) {
  return asSystem(async () => {
    const r = await testRow(token);
    await expireStale(pool, r.id);
    return testView(await testRow(token));
  });
}

/** Гость на тестовой странице нажал «Оплатить» или «Отказаться» */
export async function testPaymentAction(token: string, action: 'pay' | 'decline') {
  return asSystem(() =>
    withTx(async (client) => {
      const r = await testRow(token, true);
      if (r.status === 'pending' && r.expires_at && r.expires_at < new Date()) throw new HttpError(410, 'Срок ссылки истёк — попросите кассира показать новый QR', 'EXPIRED');
      if (r.status !== 'pending') {
        // Повторное нажатие той же кнопки — не ошибка
        if ((action === 'pay' && r.status === 'paid') || (action === 'decline' && r.status === 'cancelled')) return testView(r);
        throw new HttpError(409, r.status === 'paid' ? 'Уже оплачено' : 'Оплата по этой ссылке закрыта', 'CLOSED');
      }
      if (action === 'pay') await client.query(`UPDATE online_payments SET status = 'paid', paid_at = now(), provider_data = provider_data || '{"test": true}'::jsonb WHERE id = $1`, [r.id]);
      else await client.query(`UPDATE online_payments SET status = 'cancelled', cancelled_at = now(), error = 'Гость отказался' WHERE id = $1`, [r.id]);
      // Как у настоящих провайдеров (markPaid): касса и экраны узнают сразу
      changed('online-payments', r.business_id);
      return testView(await testRow(token));
    }),
  );
}
