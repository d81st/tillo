import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { config } from '../../config.js';
import { HttpError } from '../../middleware/errors.js';

/**
 * Ключи провайдеров (мерчант Click/Payme/Uzum, виртуальная касса) хранятся в базе зашифрованными:
 * AES-256-GCM, ключ — в переменной окружения SECRETS_KEY. Формат: «v1:» + base64(iv | tag | шифротекст).
 * Версия в начале — чтобы позже сменить ключ, не ломая уже сохранённые записи.
 */

function parseKey(raw: string): Buffer | null {
  if (!raw) return null;
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  const b = Buffer.from(raw, 'base64');
  return b.length === 32 ? b : null;
}

let cached: Buffer | null | undefined;
function key(): Buffer | null {
  if (cached !== undefined) return cached;
  cached = parseKey(config.secretsKey);
  // Без ключа в разработке и тестах — производный от JWT_SECRET, чтобы можно было проверить весь путь.
  // В production так нельзя: смена JWT_SECRET сделала бы ключи нечитаемыми, а сам секрет — общий.
  if (!cached && !config.isProd) cached = createHash('sha256').update(`tillo-secrets:${config.jwtSecret}`).digest();
  return cached;
}

/** Можно ли сейчас сохранять ключи провайдеров */
export function secretsReady(): boolean {
  return key() !== null;
}

export function encryptSecrets(data: Record<string, string>): string {
  const k = key();
  if (!k) throw new HttpError(503, 'На сервере не задан ключ шифрования (SECRETS_KEY) — ключи провайдера сохранить нельзя', 'SECRETS_KEY_MISSING');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', k, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
}

export function decryptSecrets(stored: string): Record<string, string> {
  if (!stored) return {};
  const k = key();
  if (!k || !stored.startsWith('v1:')) throw new HttpError(503, 'Ключи провайдера не читаются: проверьте SECRETS_KEY на сервере', 'SECRETS_UNREADABLE');
  const raw = Buffer.from(stored.slice(3), 'base64');
  try {
    const decipher = createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const text = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    return JSON.parse(text) as Record<string, string>;
  } catch {
    throw new HttpError(503, 'Ключи провайдера не читаются: проверьте SECRETS_KEY на сервере', 'SECRETS_UNREADABLE');
  }
}

/** Случайный токен для адресов (уведомления провайдера, страница оплаты) */
export function randomToken(bytes = 18): string {
  return randomBytes(bytes).toString('base64url');
}
