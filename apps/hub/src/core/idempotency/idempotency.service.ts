import { createHash, randomBytes } from 'node:crypto';
import { query } from '../../db/pool.js';
import type { Claim, KeyOwner } from './idempotency.types.js';

/** Сколько живёт ключ: повтор через сутки — уже новая операция */
const KEY_TTL = `interval '1 day'`;
/** Этот запуск сервера: операцию, взятую другим запуском, доводить уже некому */
const BOOT = randomBytes(6).toString('hex');
/** При выкатке старый сервер ещё доделывает своё рядом с новым — столько ему верим */
const HANDOVER = `interval '30 seconds'`;
/** Ключ — случайная строка экрана (UUID): буквы, цифры, «-» и «_» */
export const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;

/** Отпечаток запроса: тот же ключ с другим адресом или телом — не повтор, а ошибка экрана */
export function requestHash(method: string, url: string, body: unknown): string {
  return createHash('sha256')
    .update(`${method} ${url}\n${JSON.stringify(body ?? null)}`)
    .digest('hex');
}

/**
 * Занять ключ. Новый ключ (или ключ старше суток) — строка «в работе», операция проводится.
 * Иначе — что уже известно об операции с этим ключом.
 */
export async function claimKey(o: KeyOwner, key: string, hash: string): Promise<Claim> {
  const ins = await query(
    `INSERT INTO idempotency_keys (business_id, user_id, key, request_hash, boot)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (business_id, user_id, key) DO UPDATE
       SET request_hash = EXCLUDED.request_hash, status = NULL, response = NULL, created_at = now(), boot = EXCLUDED.boot, applied_at = NULL
       WHERE idempotency_keys.created_at < now() - ${KEY_TTL}
     RETURNING 1`,
    [o.businessId, o.userId, key, hash, BOOT],
  );
  if (ins.rowCount) {
    // Изредка — уборка старых ключей бизнеса (отдельной фоновой задачи для этого не нужно)
    if (Math.random() < 0.02) {
      await query(`DELETE FROM idempotency_keys WHERE business_id = $1 AND created_at < now() - ${KEY_TTL}`, [o.businessId]).catch(() => {});
    }
    return { kind: 'new' };
  }
  const { rows } = await query<{ request_hash: string; status: number | null; response: { body?: unknown } | null; orphan: boolean; applied: boolean }>(
    `SELECT request_hash, status, response, applied_at IS NOT NULL AS applied,
            boot IS DISTINCT FROM $4 AND created_at < now() - ${HANDOVER} AS orphan FROM idempotency_keys WHERE business_id = $1 AND user_id = $2 AND key = $3`,
    [o.businessId, o.userId, key, BOOT],
  );
  const row = rows[0];
  // Строку только что убрали (операция упала) — значит, ничего не проведено: можно проводить
  if (!row) return claimKey(o, key, hash);
  if (row.request_hash !== hash) return { kind: 'mismatch' };
  if (row.status === null) {
    if (!row.orphan) return { kind: 'busy' };
    // Сервер, который её начал, упал. Записалась — второй раз не проводим; не записалась — проводим сейчас (возьмёт один из повторов)
    if (row.applied) return { kind: 'applied' };
    const mine = await query(
      `UPDATE idempotency_keys SET boot = $4, created_at = now()
       WHERE business_id = $1 AND user_id = $2 AND key = $3 AND status IS NULL AND applied_at IS NULL AND boot IS DISTINCT FROM $4`,
      [o.businessId, o.userId, key, BOOT],
    );
    return mine.rowCount ? { kind: 'new' } : { kind: 'busy' };
  }
  return { kind: 'replay', status: row.status, body: row.response?.body };
}

/** Операция прошла — запомнить ответ (body === undefined — ответ без тела) */
export async function saveResult(o: KeyOwner, key: string, status: number, body: unknown): Promise<void> {
  await query(
    `UPDATE idempotency_keys SET status = $4, response = $5 WHERE business_id = $1 AND user_id = $2 AND key = $3`,
    [o.businessId, o.userId, key, status, JSON.stringify(body === undefined ? {} : { body })],
  );
}

/** Операция не прошла (ошибка, отказ) — ключ свободен: повтор проведёт её заново */
export async function releaseKey(o: KeyOwner, key: string): Promise<void> {
  await query(`DELETE FROM idempotency_keys WHERE business_id = $1 AND user_id = $2 AND key = $3 AND status IS NULL`, [o.businessId, o.userId, key]);
}
