import { query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';

/**
 * Три будущих подключения. Пока провайдеры пустые, касса работает как раньше:
 * баллы не начисляются, онлайн-оплата не создаётся, чек в налоговую не уходит.
 */
export async function foundationStatus() {
  const { rows } = await query(
    `SELECT loyalty_on, points_per, online_provider, fiscal_provider FROM foundation_config WHERE business_id = app_business_id()`,
  );
  const c = rows[0];
  const loyaltyOn = !!c?.loyalty_on;
  const online = (c?.online_provider as string) ?? '';
  const fiscal = (c?.fiscal_provider as string) ?? '';
  return {
    loyalty: { ready: loyaltyOn && Number(c?.points_per ?? 0) > 0, enabled: loyaltyOn, pointsPer: Number(c?.points_per ?? 0) },
    onlinePay: { ready: online !== '', provider: online },
    fiscal: { ready: fiscal !== '', provider: fiscal },
  };
}

export function notConnected(what: string): never {
  throw new HttpError(501, `${what} ещё не подключено. Касса работает как раньше.`, 'NOT_CONNECTED');
}
