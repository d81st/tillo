import { createPrivateKey, sign } from 'node:crypto';
import { config } from '../../config.js';
import { query } from '../../db/pool.js';
import { DEFAULT_GRACE_DAYS, subscriptionOf } from '../../core/lib/subscription.js';
import type { AppRef } from './pchall.types.js';

/**
 * Лицензия кассы ПК-зала. Касса при подключении и затем регулярно получает подписанную лицензию: какой бизнес, сколько компьютеров
 * разрешено и до какого числа. Подпись ставит только сервер (ECDSA P-256, SHA-256) закрытым ключом из окружения; касса проверяет
 * открытым ключом, который зашит в неё, — подделать лицензию, не зная ключа сервера, нельзя, а сам ключ на компьютеры клуба не попадает.
 * Срок жизни — неделя: касса без интернета работает по последней лицензии, потом новые сессии не продаются (идущие не прерываются).
 * Пока подписка бизнеса действует (в том числе пробный период и льготные дни), лицензия продлевается сама; закончилась — срок не продлевается.
 */

export const LICENSE_DAYS = 7;
const DAY = 86_400_000;

export interface LicensePayload {
  v: 1;
  businessId: number;
  app: number;
  /** Сколько компьютеров разрешено подключить */
  pcs: number;
  /** Когда выдана и до какого числа действует (ISO) */
  issuedAt: string;
  until: string;
  /** Подписка бизнеса на момент выдачи: free, paid, trial, grace, expired */
  state: string;
}

/** Закрытый ключ из окружения: PEM или base64 от PEM; пусто или не разобрать — null (лицензии не выдаются) */
export function signingKey(raw = config.licenseSigningKey) {
  const t = raw.trim();
  if (!t) return null;
  try {
    const pem = t.includes('BEGIN') ? t.replace(/\\n/g, '\n') : Buffer.from(t, 'base64').toString('utf8');
    return createPrivateKey(pem);
  } catch {
    return null;
  }
}

/** Строка для подписи: подписывается ровно та строка, что уходит кассе, — без пересборки JSON на той стороне */
export const signedText = (payload: string) => `tillo-license|${payload}`;

export function signLicense(payload: string, key = signingKey()): string | null {
  if (!key) return null;
  return sign('sha256', Buffer.from(signedText(payload)), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');
}

/**
 * Ответ кассе. configured: false — сервер не умеет подписывать (ключ не задан), касса работает без проверки.
 * machine — компьютер кассы: если он не тот, что при подключении, сайт запоминает это для владельца.
 */
export async function appLicense(app: AppRef, machine: string, now = Date.now(), key = signingKey()): Promise<{ configured: boolean; payload?: string; signature?: string }> {
  if (!key) return { configured: false };
  const b = await query<{ billing_free: boolean | null; trial_until: Date | null; paid_until: Date | null; grace_days: number | null; machine: string }>(
    `SELECT c.billing_free, c.trial_until, c.paid_until, (SELECT ps.grace_days FROM platform_settings ps WHERE ps.id = 1) AS grace_days,
            (SELECT a.machine FROM club_apps a WHERE a.id = $1) AS machine
     FROM businesses c WHERE c.id = app_business_id()`,
    [app.id],
  );
  const row = b.rows[0];
  const sub = subscriptionOf(row ?? { billing_free: false, trial_until: null, paid_until: null }, row?.grace_days ?? DEFAULT_GRACE_DAYS, now);
  // Закончилась подписка — лицензия выдаётся уже истёкшей: касса сама увидит, что продавать новые сессии нельзя
  const until = sub.state === 'expired' ? now - 1000 : now + LICENSE_DAYS * DAY;
  const payload = JSON.stringify({
    v: 1,
    businessId: app.businessId,
    app: app.id,
    pcs: config.licensePcs,
    issuedAt: new Date(now).toISOString(),
    until: new Date(until).toISOString(),
    state: sub.state,
  } satisfies LicensePayload);
  const m = machine.trim().slice(0, 100);
  if (m && row?.machine && m !== row.machine) {
    await query('UPDATE club_apps SET suspect_machine = $2, suspect_at = now() WHERE id = $1', [app.id, m]);
  }
  return { configured: true, payload, signature: signLicense(payload, key) ?? undefined };
}
