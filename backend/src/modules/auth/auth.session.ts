import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { loadAuthUser, signToken } from '../../middleware/auth.js';
import { config } from '../../config.js';
import { hashToken, userPayload } from './auth.service.js';

/**
 * Сессия устройства: refresh-токен живёт в httpOnly-cookie, access-токен — в памяти вкладки.
 * Здесь всё, что касается cookie и выдачи токенов в ответ.
 */
export const REFRESH_COOKIE = 'gc_refresh';

export type SessionMeta = { ua: string | null; ip: string | null };

export function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.cookie ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Откуда вход: устройство и адрес — для экрана администратора системы */
export function sessionMeta(req: Request): SessionMeta {
  const ua = String(req.headers['user-agent'] ?? '').slice(0, 300);
  const ip = String(req.ip ?? '').slice(0, 64);
  return { ua: ua || null, ip: ip || null };
}

export function setRefreshCookie(res: Response, token: string | null) {
  res.cookie(REFRESH_COOKIE, token ?? '', {
    httpOnly: true,
    // За прокси Render запрос приходит по HTTPS (trust proxy) — тогда cookie только для HTTPS
    secure: config.isProd || res.req.secure,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: token ? config.refreshTtlDays * 86400 * 1000 : 0,
  });
}

export async function issueRefresh(res: Response, userId: number, meta: SessionMeta) {
  const token = randomBytes(48).toString('base64url');
  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, business_id, user_agent, ip)
     VALUES ($1, $2, now() + ($3 || ' days')::interval, (SELECT business_id FROM users WHERE id = $1), $4, $5)`,
    [userId, hashToken(token), String(config.refreshTtlDays), meta.ua, meta.ip],
  );
  setRefreshCookie(res, token);
}

/** Выдать токены записи сотрудника (в нужном бизнесе) и запомнить этот бизнес для следующего входа */
export async function completeLogin(res: Response, userId: number, meta: SessionMeta) {
  const user = await loadAuthUser(userId);
  if (!user) throw new HttpError(403, 'Аккаунт заблокирован', 'BLOCKED');
  if (user.businessBlocked) throw new HttpError(403, 'Клуб заблокирован. Обратитесь к администратору системы.', 'BUSINESS_BLOCKED');
  await issueRefresh(res, user.id, meta);
  await query('UPDATE users SET last_seen_at = now() WHERE id = $1', [user.id]);
  await query('UPDATE users SET last_member_id = $1 WHERE id = $2', [user.id, user.accountId]);
  res.json({ token: signToken(user), user: await userPayload(user) });
}
