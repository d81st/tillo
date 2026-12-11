import type { FastifyReply, FastifyRequest } from 'fastify';
import type { IncomingHttpHeaders } from 'node:http';
import type { TLSSocket } from 'node:tls';
import { randomBytes } from 'node:crypto';
import { query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { loadAuthUser, signToken } from '../../middleware/auth.js';
import { config } from '../../config.js';
import { hashToken, userPayload } from './auth.service.js';
import { assertDevicePolicy, touchDevice, type DeviceRef } from '../devices/index.js';

/** Ключ устройства кассы — в заголовке (хранится в браузере устройства) */
export function deviceToken(req: { headers: IncomingHttpHeaders }): string | null {
  const v = req.headers['x-device-token'];
  return typeof v === 'string' && v ? v : null;
}

/**
 * Сессия устройства: refresh-токен живёт в httpOnly-cookie, access-токен — в памяти вкладки.
 * Здесь всё, что касается cookie и выдачи токенов в ответ.
 */
export const REFRESH_COOKIE = 'gc_refresh';

export type SessionMeta = { ua: string | null; ip: string | null };

export function readCookie(req: { headers: IncomingHttpHeaders }, name: string): string | null {
  const raw = req.headers.cookie ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Откуда вход: устройство и адрес — для экрана администратора системы */
export function sessionMeta(req: FastifyRequest): SessionMeta {
  const ua = String(req.headers['user-agent'] ?? '').slice(0, 300);
  const ip = String(req.ip ?? '').slice(0, 64);
  return { ua: ua || null, ip: ip || null };
}

/**
 * HTTPS ли запрос — как req.secure у Express с trust proxy 1: свой TLS или первое значение X-Forwarded-Proto
 * (прокси Render). У Fastify request.protocol берёт последнее значение — поэтому своя проверка.
 */
function isSecure(req: FastifyRequest): boolean {
  if ((req.raw.socket as TLSSocket).encrypted) return true;
  const h = req.headers['x-forwarded-proto'];
  const v = (Array.isArray(h) ? h.join(',') : (h ?? '')).split(',')[0].trim();
  return v === 'https';
}

/** Строка Set-Cookie — та же, что у res.cookie Express 4 (пакет cookie 0.7): порядок полей и Expires вместе с Max-Age */
export function setRefreshCookie(reply: FastifyReply, token: string | null) {
  const maxAgeMs = token ? config.refreshTtlDays * 86400 * 1000 : 0;
  const parts = [
    `${REFRESH_COOKIE}=${encodeURIComponent(token ?? '')}`,
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
    'Path=/api/auth',
    `Expires=${new Date(Date.now() + maxAgeMs).toUTCString()}`,
    'HttpOnly',
  ];
  // За прокси Render запрос приходит по HTTPS — тогда cookie только для HTTPS
  if (config.isProd || isSecure(reply.request)) parts.push('Secure');
  parts.push('SameSite=Lax');
  reply.header('set-cookie', parts.join('; '));
}

export async function issueRefresh(reply: FastifyReply, userId: number, meta: SessionMeta, deviceId: number | null = null) {
  const token = randomBytes(48).toString('base64url');
  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, business_id, user_agent, ip, device_id)
     VALUES ($1, $2, now() + ($3 || ' days')::interval, (SELECT business_id FROM users WHERE id = $1), $4, $5, $6)`,
    [userId, hashToken(token), String(config.refreshTtlDays), meta.ua, meta.ip, deviceId],
  );
  setRefreshCookie(reply, token);
}

/** Выдать токены записи сотрудника (в нужном бизнесе) и запомнить этот бизнес для следующего входа; возвращает тело ответа */
export async function completeLogin(reply: FastifyReply, userId: number, meta: SessionMeta, device: DeviceRef | null = null) {
  const user = await loadAuthUser(userId);
  if (!user) throw new HttpError(403, 'Аккаунт заблокирован', 'BLOCKED');
  if (user.businessBlocked) throw new HttpError(403, 'Клуб заблокирован. Обратитесь к администратору системы.', 'BUSINESS_BLOCKED');
  await assertDevicePolicy(user.id, device);
  await issueRefresh(reply, user.id, meta, device?.id ?? null);
  if (device) await touchDevice(device.id, user.id);
  await query('UPDATE users SET last_seen_at = now() WHERE id = $1', [user.id]);
  await query('UPDATE users SET last_member_id = $1 WHERE id = $2', [user.id, user.accountId]);
  return { token: signToken(user), user: await userPayload(user) };
}
