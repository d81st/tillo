import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../../config.js';
import { asSystem, pool, query } from '../../db/pool.js';
import { assertBusinessOpen, loadAuthUser, type AuthUser } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errors.js';
import { loginCodeChat, verifyCredentials } from '../auth/index.js';
import { assertDevicePolicy } from '../devices/index.js';
import { isManagerRole } from '../lib/account.js';
import { audit } from '../lib/audit.js';
import { extraOff, extrasOf } from '../lib/extras.js';
import type { CreateKeyInput } from './api.schema.js';
import type { ApiKeysView } from './api.types.js';

/**
 * Ключи API (учебник, глава 60): свой сайт или приложение бизнеса работает с ядром Tillo.
 * Ключ действует от имени сотрудника без управления — права, модули, подписка и журнал те же, что у него на сайте.
 */

const PREFIX = 'tillo_';
const MAX_KEYS = 10;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

export async function listKeys(user: AuthUser): Promise<ApiKeysView> {
  const [extras, keys, staff] = await Promise.all([
    extrasOf(user.businessId!),
    query<{
      id: number; name: string; tail: string; user_id: number; user_name: string; active: boolean;
      created_at: Date; expires_at: Date | null; last_used_at: Date | null; last_ip: string | null; calls: number; errors: number;
    }>(
      `SELECT k.id, k.name, k.tail, k.user_id, COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name,
              u.is_active AND u.role NOT IN ('owner', 'admin') AS active, k.created_at, k.expires_at, k.last_used_at, k.last_ip,
              COALESCE(s.calls, 0)::int AS calls, COALESCE(s.errors, 0)::int AS errors
       FROM api_keys k JOIN users u ON u.id = k.user_id
       LEFT JOIN (SELECT key_id, SUM(calls) AS calls, SUM(errors) AS errors FROM api_usage WHERE day > current_date - 30 GROUP BY key_id) s ON s.key_id = k.id
       WHERE k.revoked_at IS NULL ORDER BY k.created_at DESC`,
    ),
    query<{ id: number; name: string }>(
      `SELECT id, COALESCE(NULLIF(full_name, ''), username) AS name FROM users
       WHERE business_id = app_business_id() AND is_active AND role NOT IN ('owner', 'admin') ORDER BY 2`,
    ),
  ]);
  return {
    enabled: extras.includes('api'),
    keys: keys.rows.map((r) => ({
      id: r.id,
      name: r.name,
      tail: r.tail,
      user: { id: r.user_id, name: r.user_name, active: r.active },
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      lastUsedAt: r.last_used_at,
      lastIp: r.last_ip,
      calls: r.calls,
      errors: r.errors,
    })),
    staff: staff.rows,
  };
}

/** Новый ключ. Сам ключ — только в этом ответе: в базе остаётся хеш */
export async function createKey(d: CreateKeyInput, user: AuthUser) {
  if (!(await extrasOf(user.businessId!)).includes('api')) throw extraOff('api');
  const member = await query<{ role: string; is_active: boolean }>('SELECT role, is_active FROM users WHERE id = $1 AND business_id = app_business_id()', [d.userId]);
  if (!member.rows[0]?.is_active) throw new HttpError(404, 'Сотрудник не найден или отключён', 'NOT_FOUND', 'userId');
  // Украденный ключ не должен открывать управление бизнесом
  if (isManagerRole(member.rows[0].role)) throw new HttpError(400, 'Ключ выдают сотруднику без управления — заведите отдельного, например «Сайт»', 'MANAGER_KEY', 'userId');
  const active = await query<{ n: number }>('SELECT COUNT(*)::int AS n FROM api_keys WHERE revoked_at IS NULL');
  if (active.rows[0].n >= MAX_KEYS) throw new HttpError(409, `Ключей может быть не больше ${MAX_KEYS} — отзовите ненужный`, 'TOO_MANY');
  const token = PREFIX + randomBytes(32).toString('base64url');
  const { rows } = await query<{ id: number }>(
    `INSERT INTO api_keys (user_id, name, token_hash, tail, created_by, expires_at) VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6)) RETURNING id`,
    [d.userId, d.name, hash(token), token.slice(-4), user.id, d.days],
  );
  await audit(pool, user.id, 'api.key_create', 'api_key', rows[0].id, null, { name: d.name, employeeId: d.userId, days: d.days });
  return { id: rows[0].id, token };
}

export async function revokeKey(id: number, user: AuthUser) {
  const r = await query<{ name: string }>('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING name', [id]);
  if (!r.rows[0]) throw new HttpError(404, 'Ключ не найден или уже отозван');
  await audit(pool, user.id, 'api.key_revoke', 'api_key', id, { name: r.rows[0].name }, null);
  return { ok: true };
}

/* ---------------------------------- Вызов по ключу ---------------------------------- */

export interface ApiKey {
  id: number;
  businessId: number;
  userId: number;
}

/** Ключ из заголовка Authorization. Отозван, просрочен или выдуман — один и тот же отказ */
export async function keyFrom(authorization: string | undefined): Promise<ApiKey> {
  const token = /^Bearer (tillo_[A-Za-z0-9_-]{43})$/.exec(authorization ?? '')?.[1];
  const { rows } = token
    ? await asSystem(() =>
        query<{ id: number; business_id: number; user_id: number; paid: boolean }>(
          `SELECT k.id, k.business_id, k.user_id, EXISTS (SELECT 1 FROM business_extras e WHERE e.business_id = k.business_id AND e.extra = 'api') AS paid
           FROM api_keys k WHERE k.token_hash = $1 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now())`,
          [hash(token)],
        ),
      )
    : { rows: [] };
  if (!rows[0]) throw new HttpError(401, 'Нужен действующий ключ API: заголовок Authorization: Bearer tillo_…', 'BAD_KEY');
  if (!rows[0].paid) throw extraOff('api');
  return { id: rows[0].id, businessId: rows[0].business_id, userId: rows[0].user_id };
}

/** Подпись входа сотрудника через чужой сайт — свой ключ: обычные экраны такой токен не принимают, и наоборот */
const SESSION_SECRET = createHash('sha256').update(`${config.jwtSecret}:api-session`).digest('hex');
const SESSION_HOURS = 12;

/** От чьего имени вызов: сотрудник, вошедший через этот сайт, или тот, на кого выдан ключ */
export async function apiUser(key: ApiKey, session: string | undefined): Promise<AuthUser> {
  let id = key.userId;
  let epoch: number | null = null;
  if (session) {
    try {
      const p = jwt.verify(session, SESSION_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
      if (p.key !== key.id) throw new Error('чужой ключ');
      id = Number(p.sub);
      epoch = Number(p.sv);
    } catch {
      throw new HttpError(401, 'Вход сотрудника закончился — войдите заново', 'SESSION_EXPIRED');
    }
  }
  const user = await loadAuthUser(id);
  if (!user || user.businessId !== key.businessId) throw new HttpError(401, 'Сотрудник отключён', 'EMPLOYEE_OFF');
  if (epoch !== null && epoch !== user.sessionEpoch) throw new HttpError(401, 'Вход сотрудника закончился — войдите заново', 'SESSION_EXPIRED');
  // Сотрудника ключа сделали администратором — ключ не получает управление вместе с ним
  if (epoch === null && isManagerRole(user.role)) throw new HttpError(403, 'Ключ выдан сотруднику, который теперь управляет бизнесом, — выдайте новый', 'MANAGER_KEY');
  assertBusinessOpen(user);
  return user;
}

/** Вход сотрудника на сайте клиента: его логин и пароль → сессия на 12 часов. Действия — от его имени и с его правами */
export async function openSession(key: ApiKey, username: string, password: string) {
  return asSystem(async () => {
    const account = await verifyCredentials(username, password);
    const { rows } = await query<{ id: number }>(
      `SELECT u.id FROM users u WHERE COALESCE(u.account_id, u.id) = (SELECT COALESCE(account_id, id) FROM users WHERE id = $1) AND u.business_id = $2 AND u.is_active`,
      [account, key.businessId],
    );
    if (!rows[0]) throw new HttpError(403, 'Вы не работаете в этом бизнесе', 'OTHER_BUSINESS');
    // Правила входа бизнеса действуют и здесь: код из Telegram и «только с касс клуба»
    if (await loginCodeChat(rows[0].id)) throw new HttpError(403, 'У вас включён вход с кодом из Telegram — войдите на сайте Tillo', 'TWO_STEP');
    await assertDevicePolicy(rows[0].id, null);
    const user = await loadAuthUser(rows[0].id);
    if (!user) throw new HttpError(401, 'Сотрудник отключён', 'EMPLOYEE_OFF');
    if (user.mustChangePassword) throw new HttpError(403, 'Сначала смените временный пароль на сайте Tillo', 'PASSWORD_CHANGE_REQUIRED');
    const session = jwt.sign({ sub: String(user.id), key: key.id, sv: user.sessionEpoch }, SESSION_SECRET, { algorithm: 'HS256', expiresIn: `${SESSION_HOURS}h` });
    return { session, expiresAt: new Date(Date.now() + SESSION_HOURS * 3_600_000), employee: whoIs(user) };
  });
}

const whoIs = (u: AuthUser) => ({ id: u.id, name: u.fullName || u.username, role: u.role, permissions: u.permissions });

/** Проверка ключа и сведения для экрана: бизнес, модули и права */
export const me = (u: AuthUser) => ({
  business: { id: u.businessId, name: u.businessName, industry: u.industry, modules: u.modules, readOnly: u.subscription.readOnly },
  employee: whoIs(u),
});

/* ---------------------------------- Учёт вызовов ---------------------------------- */

const counted = new Map<number, { businessId: number; calls: number; errors: number; ip: string }>();

/** Вызовы копятся в памяти и раз в полминуты уходят в базу одной записью на ключ */
export function countCall(key: ApiKey, ok: boolean, ip: string): void {
  const c = counted.get(key.id) ?? { businessId: key.businessId, calls: 0, errors: 0, ip };
  c.calls += 1;
  if (!ok) c.errors += 1;
  c.ip = ip;
  counted.set(key.id, c);
}

export async function saveUsage(): Promise<void> {
  const batch = [...counted];
  counted.clear();
  for (const [id, c] of batch) {
    await asSystem(async () => {
      await query(
        `INSERT INTO api_usage (business_id, key_id, day, calls, errors) VALUES ($1, $2, current_date, $3, $4)
         ON CONFLICT (key_id, day) DO UPDATE SET calls = api_usage.calls + $3, errors = api_usage.errors + $4`,
        [c.businessId, id, c.calls, c.errors],
      );
      await query('UPDATE api_keys SET last_used_at = now(), last_ip = $2 WHERE id = $1', [id, c.ip]);
    }).catch((e) => console.error('[api] учёт вызовов:', e instanceof Error ? e.message : e));
  }
}
setInterval(() => void saveUsage(), 30_000).unref();
