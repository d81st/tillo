import type { QueryResultRow } from 'pg';
import { hashPassword } from '../lib/password.js';
import { randomInt } from 'node:crypto';
import { asSystem, query } from '../../db/pool.js';
import { withTx } from '../lib/db.js';
import { auditBusiness as businessAudit } from '../lib/audit.js';
import { isolationEnforced } from '../lib/isolation.js';
import { insertBusiness } from '../lib/business.js';
import { EXTRA_KEYS, EXTRAS, extraLabel, type ExtraKey } from '../lib/extras.js';
import { changed } from '../live/index.js';
import { DEFAULT_GRACE_DAYS, subscriptionOf } from '../lib/subscription.js';
import { config } from '../../config.js';
import { HttpError } from '../../middleware/errors.js';
import type { CreateBusinessInput } from './platform.schema.js';
import type { Role } from '../lib/permissions.js';
import { deviceLabel } from '../lib/device-label.js';
import { tg } from '../telegram/telegram.api.js';

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Временный пароль вида «k7mpq-x3vta»: владелец обязан сменить его при первом входе */
function tempPassword(): string {
  const part = () => Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${part()}-${part()}`;
}

/** Клубы: название, отрасль, статус, владелец, число сотрудников — без клиентов и денег */
export async function listBusinesses() {
  const { rows } = await asSystem(() =>
    query(
      `SELECT c.id, c.name, c.status, c.created_at, c.blocked_at,
              c.billing_free, c.trial_until, c.paid_until, c.plan_id, c.signup_source, c.contact_phone,
              (SELECT bp.name FROM billing_plans bp WHERE bp.id = c.plan_id) AS plan_name,
              (SELECT ps.grace_days FROM platform_settings ps WHERE ps.id = 1) AS grace_days,
              (SELECT COALESCE(array_agg(e.extra), '{}') FROM business_extras e WHERE e.business_id = c.id) AS extras,
              (SELECT bs.industry FROM business_settings bs WHERE bs.business_id = c.id) AS industry,
              o.id AS owner_id, o.username AS owner_username, o.full_name AS owner_name,
              o.last_seen_at AS owner_last_seen,
              (SELECT a.must_change_password FROM users a WHERE a.id = COALESCE(o.account_id, o.id)) AS owner_must_change,
              (SELECT COUNT(*)::int FROM users u WHERE u.business_id = c.id AND u.is_active) AS staff_count
       FROM businesses c
       LEFT JOIN users o ON o.business_id = c.id AND o.role = 'owner'
       ORDER BY c.id`,
    ),
  );
  return (
    rows.map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      industry: r.industry ?? 'game_club',
      createdAt: r.created_at,
      blockedAt: r.blocked_at,
      staffCount: r.staff_count,
      // Подписка: состояние, срок и откуда бизнес взялся — денег и клиентов бизнеса здесь по-прежнему нет
      subscription: subscriptionOf(r as never, r.grace_days ?? DEFAULT_GRACE_DAYS),
      trialUntil: r.trial_until,
      paidUntil: r.paid_until,
      planId: r.plan_id,
      signupSource: r.signup_source,
      contactPhone: r.contact_phone,
      extras: EXTRA_KEYS.filter((k) => (r.extras as string[]).includes(k)),
      owner: r.owner_id
        ? { id: r.owner_id, username: r.owner_username, fullName: r.owner_name, lastSeenAt: r.owner_last_seen, mustChangePassword: r.owner_must_change }
        : null,
    }))
  );
}

/** Регистрация клуба: владелец получает временный пароль, показанный один раз */
export async function createBusiness(b: CreateBusinessInput, userId: number) {
  // Без изоляции на уровне базы второй клуб видел бы данные первого — не регистрируем
  if (config.isProd && !(await isolationEnforced())) {
    throw new HttpError(503, 'Роль базы данных обходит изоляцию клубов — регистрация новых клубов отключена', 'ISOLATION_OFF');
  }
  const password = tempPassword();
  const hash = await hashPassword(password);
  const business = await asSystem(() =>
    withTx(async (client) => {
      const dup = await client.query('SELECT 1 FROM users WHERE LOWER(username) = LOWER($1)', [b.ownerUsername]);
      if (dup.rowCount) throw new HttpError(409, 'Такой логин уже занят', 'DUPLICATE', 'ownerUsername');
      const businessId = await insertBusiness(client, { name: b.name, industry: b.industry ?? 'game_club', source: 'platform' });
      const o = await client.query<{ id: number }>(
        `INSERT INTO users (business_id, username, password_hash, full_name, role, discount_limit_pct, must_change_password)
         VALUES ($1, $2, $3, $4, 'owner', 100, TRUE) RETURNING id`,
        [businessId, b.ownerUsername, hash, b.ownerFullName],
      );
      await businessAudit(client, businessId, userId, 'platform.business_create', { name: b.name, owner: b.ownerUsername, industry: b.industry ?? 'game_club' });
      return { id: businessId, ownerId: o.rows[0].id };
    }),
  );
  // Временный пароль показывается один раз — в базе хранится только хэш
  return ({ id: business.id, owner: { id: business.ownerId, username: b.ownerUsername, tempPassword: password } });
}

export async function renameBusiness(id: number, b: { name: string }, userId: number) {
  await asSystem(() =>
    withTx(async (client) => {
      const r = await client.query('UPDATE businesses SET name = $1 WHERE id = $2', [b.name, id]);
      if (!r.rowCount) throw new HttpError(404, 'Клуб не найден');
      await client.query('UPDATE business_settings SET name = $1, updated_at = now() WHERE business_id = $2', [b.name, id]);
      await businessAudit(client, id, userId, 'platform.business_rename', { name: b.name });
    }),
  );
  return ({ ok: true });
}

/** Какие услуги бывают — для окна «Услуги» */
export const extrasCatalog = () => EXTRAS.map((e) => ({ key: e.key, label: e.label, about: e.about }));

/** Подключить или отключить услугу за доплату. Настроенное бизнесом не стирается: подключат снова — всё на месте */
export async function setExtra(id: number, extra: ExtraKey, on: boolean, userId: number) {
  await asSystem(() =>
    withTx(async (client) => {
      const b = await client.query('SELECT 1 FROM businesses WHERE id = $1', [id]);
      if (!b.rowCount) throw new HttpError(404, 'Бизнес не найден');
      const r = on
        ? await client.query('INSERT INTO business_extras (business_id, extra, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [id, extra, userId])
        : await client.query('DELETE FROM business_extras WHERE business_id = $1 AND extra = $2', [id, extra]);
      if (r.rowCount) await businessAudit(client, id, userId, on ? 'platform.extra_on' : 'platform.extra_off', { extra: extraLabel(extra) });
    }),
  );
  // У владельца «Подписка» и вид программы обновятся сами
  changed('billing', id);
  changed('brand', id);
  return { ok: true as const };
}

/** Блокировка и разблокировка клуба. Заблокированный клуб выходит отовсюду: refresh-токены сотрудников отзываются */
export async function setBusinessStatus(id: number, status: 'blocked' | 'active', reason: string, userId: number) {
  await asSystem(() =>
    withTx(async (client) => {
      const r = await client.query(
        `UPDATE businesses SET status = $1, blocked_at = CASE WHEN $1 = 'blocked' THEN now() ELSE NULL END WHERE id = $2`,
        [status, id],
      );
      if (!r.rowCount) throw new HttpError(404, 'Клуб не найден');
      if (status === 'blocked') {
        await client.query(`UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, 'blocked') WHERE business_id = $1 AND revoked_at IS NULL`, [id]);
      }
      await businessAudit(client, id, userId, status === 'blocked' ? 'platform.business_block' : 'platform.business_unblock', null, reason);
    }),
  );
  return { ok: true };
}

/** Сброс пароля владельца: новый временный пароль, все входы аккаунта закрываются, запись в журнал клуба */
export async function resetOwnerPassword(id: number, userId: number) {
  const password = tempPassword();
  const hash = await hashPassword(password);
  const owner = await asSystem(() =>
    withTx(async (client) => {
      // Владелец может входить общим логином из другого своего бизнеса — пароль у основной записи аккаунта
      const o = await client.query<{ id: number; username: string }>(
        `UPDATE users SET password_hash = $1, must_change_password = TRUE, failed_logins = 0, locked_until = NULL,
             session_epoch = session_epoch + 1
         WHERE id = (SELECT COALESCE(account_id, id) FROM users WHERE business_id = $2 AND role = 'owner') RETURNING id, username`,
        [hash, id],
      );
      if (!o.rows[0]) throw new HttpError(404, 'У клуба нет владельца');
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, 'password')
         WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE COALESCE(account_id, id) = $1)`,
        [o.rows[0].id],
      );
      // Сброс — путь восстановления и для владельца, потерявшего телефон: вход с кодом из Telegram выключаем (глава 33)
      const code = await client.query<{ chat_id: string | null }>('UPDATE owner_telegram SET login_code = FALSE WHERE account_id = $1 AND login_code RETURNING chat_id', [o.rows[0].id]);
      // Запись видна владельцу в журнале клуба: сброс не может пройти незаметно
      await businessAudit(client, id, userId, 'platform.owner_password_reset', { owner: o.rows[0].username, loginCodeOff: !!code.rowCount });
      return { ...o.rows[0], codeChat: code.rows[0]?.chat_id ?? null };
    }),
  );
  // Владелец узнаёт о сбросе в Telegram, даже если сбрасывал не он
  if (owner.codeChat) {
    await tg('sendMessage', {
      chat_id: owner.codeChat,
      text: '⚠️ Администратор системы Tillo сбросил ваш пароль, вход с кодом из Telegram выключен. Если вы об этом не просили — свяжитесь с администратором.',
    }).catch(() => undefined);
  }
  return ({ owner: { id: owner.id, username: owner.username, tempPassword: password } });
}

const ENDED: Record<string, string> = {
  logout: 'вышел',
  password: 'пароль сменён',
  reuse: 'повтор входа',
  switch: 'смена бизнеса',
  blocked: 'бизнес заблокирован',
  staff_off: 'сотрудник отключён',
};

interface SessionRow extends QueryResultRow {
  id: number;
  user_id: number;
  created_at: Date;
  revoked_at?: Date | null;
  ended_reason?: string | null;
  user_agent: string | null;
  ip: string | null;
  username: string;
  full_name: string;
  role: Role;
  last_seen_at?: Date | null;
  business_id: number | null;
  business_name: string | null;
  online?: boolean | null;
}

interface LockedRow extends QueryResultRow {
  username: string;
  role: Role;
  failed_logins: number;
  locked_until: Date;
  business_name: string | null;
}

/** Устройство человека: одинаковые входы (тот же браузер и адрес) — одной строкой со счётчиком */
interface DeviceView {
  device: string;
  ip: string | null;
  count: number;
  firstAt: Date;
  lastAt: Date;
}

/**
 * Кто сейчас может войти без пароля и с каких устройств — по людям, а не по каждому входу:
 * десятки входов одного человека с одного браузера — одна строка «Chrome · Windows × 12».
 * Плюс закрытые за 7 дней и заблокированные учётки. Данных клиентов и денег здесь нет.
 */
export async function securityOverview() {
  const data = await asSystem(async () => {
    const open = await query<SessionRow>(
      `SELECT rt.id, rt.user_id, rt.created_at, rt.user_agent, rt.ip,
              u.username, u.full_name, u.role, u.last_seen_at,
              c.id AS business_id, c.name AS business_name,
              (u.last_seen_at > now() - interval '15 minutes') AS online
       FROM refresh_tokens rt
       JOIN users u ON u.id = rt.user_id
       LEFT JOIN businesses c ON c.id = COALESCE(rt.business_id, u.business_id)
       WHERE rt.revoked_at IS NULL AND rt.expires_at > now() AND u.is_active
       ORDER BY rt.created_at DESC
       LIMIT 5000`,
    );
    const closed = await query<SessionRow>(
      `SELECT rt.id, rt.user_id, rt.created_at, rt.revoked_at, rt.ended_reason, rt.user_agent, rt.ip,
              u.username, u.full_name, u.role, c.id AS business_id, c.name AS business_name
       FROM refresh_tokens rt
       JOIN users u ON u.id = rt.user_id
       LEFT JOIN businesses c ON c.id = COALESCE(rt.business_id, u.business_id)
       -- Без причины закрывается только плановая замена ключа (каждые 15 минут) — это не закрытие входа
       WHERE rt.revoked_at > now() - interval '7 days' AND rt.ended_reason IS NOT NULL
       ORDER BY rt.revoked_at DESC
       LIMIT 300`,
    );
    const locked = await query<LockedRow>(
      `SELECT u.username, u.role, u.failed_logins, u.locked_until, c.name AS business_name
       FROM users u
       LEFT JOIN businesses c ON c.id = u.business_id
       WHERE u.account_id IS NULL AND u.locked_until > now()`,
    );
    return { open: open.rows, closed: closed.rows, locked: locked.rows };
  });

  const people = new Map<number, {
    userId: number; username: string; fullName: string; role: Role; businessId: number | null; businessName: string | null;
    lastSeenAt: Date | null; online: boolean; sessionCount: number; devices: Map<string, DeviceView>;
  }>();
  for (const r of data.open) {
    let p = people.get(r.user_id);
    if (!p) {
      p = {
        userId: r.user_id, username: r.username, fullName: r.full_name, role: r.role,
        businessId: r.business_id, businessName: r.business_name,
        lastSeenAt: r.last_seen_at ?? null, online: !!r.online, sessionCount: 0, devices: new Map(),
      };
      people.set(r.user_id, p);
    }
    p.sessionCount++;
    const device = deviceLabel(r.user_agent);
    const key = `${device}|${r.ip ?? ''}`;
    const d = p.devices.get(key);
    if (d) {
      d.count++;
      if (r.created_at < d.firstAt) d.firstAt = r.created_at;
      if (r.created_at > d.lastAt) d.lastAt = r.created_at;
    } else p.devices.set(key, { device, ip: r.ip, count: 1, firstAt: r.created_at, lastAt: r.created_at });
  }
  const list = [...people.values()]
    .map((p) => ({ ...p, devices: [...p.devices.values()].sort((a, b) => +b.lastAt - +a.lastAt) }))
    // Сначала те, кто сейчас в системе, потом по последней активности
    .sort((a, b) => Number(b.online) - Number(a.online) || +(b.lastSeenAt ?? 0) - +(a.lastSeenAt ?? 0));

  return {
    totals: {
      openSessions: data.open.length,
      people: list.length,
      online: list.filter((p) => p.online).length,
    },
    people: list,
    closed: data.closed.map((r) => ({
      id: r.id,
      username: r.username,
      fullName: r.full_name,
      role: r.role,
      businessName: r.business_name,
      createdAt: r.created_at,
      revokedAt: r.revoked_at ?? null,
      endedReason: r.ended_reason ? ENDED[r.ended_reason] ?? 'сессия закрыта' : 'сессия закрыта',
      device: deviceLabel(r.user_agent),
      ip: r.ip,
    })),
    locked: data.locked.map((r) => ({
      username: r.username,
      role: r.role,
      businessName: r.business_name,
      failedLogins: r.failed_logins,
      lockedUntil: r.locked_until,
    })),
  };
}
