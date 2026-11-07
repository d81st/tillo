import { Router } from 'express';
import type { QueryResultRow } from 'pg';
import { INDUSTRIES } from '../../lib/settings.js';
import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { asSystem, query } from '../../db/pool.js';
import { withTx, type Db } from '../../lib/db.js';
import { isolationEnforced } from '../../lib/isolation.js';
import { config } from '../../config.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, superadminOnly } from '../../middleware/auth.js';

/**
 * Администратор системы: регистрирует клубы, блокирует их и сбрасывает пароль владельца.
 * Видит только сведения о клубе (название, владелец, статус, число сотрудников) —
 * ни клиентов, ни денег, ни отчётов. Каждое его действие пишется в аудит клуба.
 */
export const platformRouter = Router();
platformRouter.use(authRequired, superadminOnly);

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Временный пароль вида «k7mpq-x3vta»: владелец обязан сменить его при первом входе */
export function tempPassword(): string {
  const part = () => Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${part()}-${part()}`;
}

/** Запись в аудит конкретного клуба (в системном режиме клуб соединения не задан) */
async function clubAudit(db: Db, clubId: number, userId: number, action: string, newValue: unknown, note = '') {
  await db.query(
    `INSERT INTO audit_log (club_id, user_id, action, entity, entity_id, new_value, note)
     VALUES ($1, $2, $3, 'club', $1, $4, $5)`,
    [clubId, userId, action, newValue === null ? null : JSON.stringify(newValue), note],
  );
}

const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Логин — минимум 3 символа')
  .max(30)
  .regex(/^[a-zA-Z0-9_.-]+$/, 'Логин — только латиница, цифры и _ . -');

platformRouter.get(
  '/clubs',
  asyncHandler(async (_req, res) => {
    const { rows } = await asSystem(() =>
      query(
        `SELECT c.id, c.name, c.status, c.created_at, c.blocked_at,
                (SELECT bs.industry FROM business_settings bs WHERE bs.club_id = c.id) AS industry,
                o.id AS owner_id, o.username AS owner_username, o.full_name AS owner_name,
                o.last_seen_at AS owner_last_seen,
                (SELECT a.must_change_password FROM users a WHERE a.id = COALESCE(o.account_id, o.id)) AS owner_must_change,
                (SELECT COUNT(*)::int FROM users u WHERE u.club_id = c.id AND u.is_active) AS staff_count
         FROM clubs c
         LEFT JOIN users o ON o.club_id = c.id AND o.role = 'owner'
         ORDER BY c.id`,
      ),
    );
    res.json(
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        status: r.status,
        industry: r.industry ?? 'game_club',
        createdAt: r.created_at,
        blockedAt: r.blocked_at,
        staffCount: r.staff_count,
        owner: r.owner_id
          ? { id: r.owner_id, username: r.owner_username, fullName: r.owner_name, lastSeenAt: r.owner_last_seen, mustChangePassword: r.owner_must_change }
          : null,
      })),
    );
  }),
);

platformRouter.post(
  '/clubs',
  asyncHandler(async (req, res) => {
    const b = parseBody(
      z.object({
        name: z.string().trim().min(1, 'Укажите название клуба').max(60),
        ownerUsername: usernameSchema,
        ownerFullName: z.string().trim().min(1, 'Укажите имя владельца').max(100),
        // Отрасль: владелец может уточнить её при первом входе
        industry: z.enum(INDUSTRIES).optional(),
      }),
      req.body,
    );
    // Без изоляции на уровне базы второй клуб видел бы данные первого — не регистрируем
    if (config.isProd && !(await isolationEnforced())) {
      throw new HttpError(503, 'Роль базы данных обходит изоляцию клубов — регистрация новых клубов отключена', 'ISOLATION_OFF');
    }
    const password = tempPassword();
    const hash = await bcrypt.hash(password, 10);
    const club = await asSystem(() =>
      withTx(async (client) => {
        const dup = await client.query('SELECT 1 FROM users WHERE LOWER(username) = LOWER($1)', [b.ownerUsername]);
        if (dup.rowCount) throw new HttpError(409, 'Такой логин уже занят', 'DUPLICATE', 'ownerUsername');
        const c = await client.query<{ id: number }>('INSERT INTO clubs (name) VALUES ($1) RETURNING id', [b.name]);
        const clubId = c.rows[0].id;
        await client.query('INSERT INTO business_settings (id, club_id, name, industry) VALUES ($1, $1, $2, $3)', [clubId, b.name, b.industry ?? 'game_club']);
        const o = await client.query<{ id: number }>(
          `INSERT INTO users (club_id, username, password_hash, full_name, role, discount_limit_pct, must_change_password)
           VALUES ($1, $2, $3, $4, 'owner', 100, TRUE) RETURNING id`,
          [clubId, b.ownerUsername, hash, b.ownerFullName],
        );
        await clubAudit(client, clubId, req.user!.id, 'platform.club_create', { name: b.name, owner: b.ownerUsername, industry: b.industry ?? 'game_club' });
        return { id: clubId, ownerId: o.rows[0].id };
      }),
    );
    // Временный пароль показывается один раз — в базе хранится только хэш
    res.status(201).json({ id: club.id, owner: { id: club.ownerId, username: b.ownerUsername, tempPassword: password } });
  }),
);

platformRouter.put(
  '/clubs/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(z.object({ name: z.string().trim().min(1, 'Укажите название клуба').max(60) }), req.body);
    await asSystem(() =>
      withTx(async (client) => {
        const r = await client.query('UPDATE clubs SET name = $1 WHERE id = $2', [b.name, id]);
        if (!r.rowCount) throw new HttpError(404, 'Клуб не найден');
        await client.query('UPDATE business_settings SET name = $1, updated_at = now() WHERE club_id = $2', [b.name, id]);
        await clubAudit(client, id, req.user!.id, 'platform.club_rename', { name: b.name });
      }),
    );
    res.json({ ok: true });
  }),
);

for (const [path, status] of [
  ['block', 'blocked'],
  ['unblock', 'active'],
] as const) {
  platformRouter.post(
    `/clubs/:id(\\d+)/${path}`,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const { reason } = parseBody(z.object({ reason: z.string().trim().max(300).optional().default('') }), req.body ?? {});
      await asSystem(() =>
        withTx(async (client) => {
          const r = await client.query(
            `UPDATE clubs SET status = $1, blocked_at = CASE WHEN $1 = 'blocked' THEN now() ELSE NULL END WHERE id = $2`,
            [status, id],
          );
          if (!r.rowCount) throw new HttpError(404, 'Клуб не найден');
          // Заблокированный клуб выходит отовсюду: refresh-токены сотрудников отзываются
          if (status === 'blocked') {
            await client.query(`UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, 'blocked') WHERE club_id = $1 AND revoked_at IS NULL`, [id]);
          }
          await clubAudit(client, id, req.user!.id, status === 'blocked' ? 'platform.club_block' : 'platform.club_unblock', null, reason);
        }),
      );
      res.json({ ok: true });
    }),
  );
}

platformRouter.post(
  '/clubs/:id(\\d+)/reset-owner-password',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const password = tempPassword();
    const hash = await bcrypt.hash(password, 10);
    const owner = await asSystem(() =>
      withTx(async (client) => {
        // Владелец может входить общим логином из другого своего бизнеса — пароль у основной записи аккаунта
        const o = await client.query<{ id: number; username: string }>(
          `UPDATE users SET password_hash = $1, must_change_password = TRUE, failed_logins = 0, locked_until = NULL,
               session_epoch = session_epoch + 1
           WHERE id = (SELECT COALESCE(account_id, id) FROM users WHERE club_id = $2 AND role = 'owner') RETURNING id, username`,
          [hash, id],
        );
        if (!o.rows[0]) throw new HttpError(404, 'У клуба нет владельца');
        await client.query(
          `UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, 'password')
           WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE COALESCE(account_id, id) = $1)`,
          [o.rows[0].id],
        );
        // Запись видна владельцу в журнале клуба: сброс не может пройти незаметно
        await clubAudit(client, id, req.user!.id, 'platform.owner_password_reset', { owner: o.rows[0].username });
        return o.rows[0];
      }),
    );
    res.json({ owner: { id: owner.id, username: owner.username, tempPassword: password } });
  }),
);

/** Короткое имя устройства из строки браузера. Сырой заголовок наружу не отдаём */
function deviceLabel(ua: string | null): string {
  if (!ua) return 'Не записано';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) && !/Chrome\//.test(ua) ? 'Safari' : '';
  const label = [browser, os].filter(Boolean).join(' · ');
  return label || 'Браузер';
}

const ENDED: Record<string, string> = {
  logout: 'вышел',
  password: 'пароль сменён',
  reuse: 'повтор входа',
  switch: 'смена бизнеса',
  blocked: 'клуб заблокирован',
  staff_off: 'сотрудник отключён',
};

interface SessionRow extends QueryResultRow {
  id: number;
  created_at: Date;
  revoked_at?: Date | null;
  ended_reason?: string | null;
  user_agent: string | null;
  ip: string | null;
  username: string;
  full_name: string;
  role: string;
  last_seen_at?: Date | null;
  club_name: string | null;
  online?: boolean | null;
}

interface LockedRow extends QueryResultRow {
  username: string;
  role: string;
  failed_logins: number;
  locked_until: Date;
  club_name: string | null;
}

platformRouter.get(
  '/security',
  asyncHandler(async (_req, res) => {
    const data = await asSystem(async () => {
      const active = await query<SessionRow>(
        `SELECT rt.id, rt.created_at, rt.user_agent, rt.ip,
                u.username, u.full_name, u.role, u.last_seen_at,
                c.name AS club_name,
                (u.last_seen_at > now() - interval '15 minutes') AS online
         FROM refresh_tokens rt
         JOIN users u ON u.id = rt.user_id
         LEFT JOIN clubs c ON c.id = COALESCE(rt.club_id, u.club_id)
         WHERE rt.revoked_at IS NULL AND rt.expires_at > now() AND u.is_active
         ORDER BY u.last_seen_at DESC NULLS LAST, rt.created_at DESC
         LIMIT 100`,
      );
      const recent = await query<SessionRow>(
        `SELECT rt.id, rt.created_at, rt.revoked_at, rt.ended_reason, rt.user_agent, rt.ip,
                u.username, u.full_name, u.role, c.name AS club_name
         FROM refresh_tokens rt
         JOIN users u ON u.id = rt.user_id
         LEFT JOIN clubs c ON c.id = COALESCE(rt.club_id, u.club_id)
         WHERE rt.revoked_at > now() - interval '7 days'
         ORDER BY rt.revoked_at DESC
         LIMIT 40`,
      );
      const locked = await query<LockedRow>(
        `SELECT u.username, u.role, u.failed_logins, u.locked_until, c.name AS club_name
         FROM users u
         LEFT JOIN clubs c ON c.id = u.club_id
         WHERE u.account_id IS NULL AND u.locked_until > now()`,
      );
      return { active: active.rows, recent: recent.rows, locked: locked.rows };
    });
    const mapSession = (r: SessionRow) => ({
      id: r.id,
      username: r.username,
      fullName: r.full_name,
      role: r.role,
      clubName: r.club_name,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at ?? null,
      revokedAt: r.revoked_at ?? null,
      endedReason: r.ended_reason ? ENDED[r.ended_reason] ?? 'сессия закрыта' : r.revoked_at ? 'сессия закрыта' : null,
      device: deviceLabel(r.user_agent),
      ip: r.ip,
      online: !!r.online,
    });
    res.json({
      active: data.active.map(mapSession),
      recent: data.recent.map(mapSession),
      locked: data.locked.map((r) => ({
        username: r.username,
        role: r.role,
        clubName: r.club_name,
        failedLogins: r.failed_logins,
        lockedUntil: r.locked_until,
      })),
    });
  }),
);
