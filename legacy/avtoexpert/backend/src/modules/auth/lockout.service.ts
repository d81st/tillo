import { and, count, eq, gt, lt, or, type SQL } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { authFailures } from '../../db/schema.js';
import { logger } from '../../shared/logger/logger.js';

/**
 * Ошибок пароля за {@link LOCKOUT_WINDOW_MS} с одного адреса для одного логина,
 * после которых этот вход закрывается (5-я ошибка закрывает).
 */
export const LOCKOUT_THRESHOLD = 5;
/**
 * Ошибок для одного логина с любых адресов: посторонний может закрыть чужой
 * логин только после стольких попыток, а подобрать пароль — нет.
 */
export const LOGIN_LOCKOUT_THRESHOLD = 10;
/**
 * Ошибок с одного адреса по любым логинам. Весь офис выходит в интернет с
 * одного адреса: 5 опечаток у разных сотрудников не должны закрывать вход всем.
 */
export const IP_LOCKOUT_THRESHOLD = 20;

/**
 * Sliding window length used for both the failure counter and the lockout
 * duration: 900 seconds / 15 minutes.
 */
export const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
/** Записи о неудачных входах старше суток удаляются. */
const KEEP_FAILURES_MS = 24 * 60 * 60 * 1000;

/**
 * Identifies an authentication attempt for lockout purposes: the client IP
 * and the login (`email`) that was tried.
 */
export interface LockoutKey {
  clientIp: string;
  email?: string;
}

/**
 * Строки, которые сбрасывает успешный вход: тот же адрес или тот же логин
 * `(client_ip = $ip OR email = $email)`; без логина — только адрес.
 */
function failuresKeyCondition(key: LockoutKey): SQL {
  const ipClause = eq(authFailures.clientIp, key.clientIp);
  if (!key.email) {
    return ipClause;
  }
  // biome-ignore lint/style/noNonNullAssertion: email presence checked above
  return or(ipClause, eq(authFailures.email, key.email))!;
}

/** Resolves the lower bound of the sliding window relative to `now`. */
function windowStart(now: Date): Date {
  return new Date(now.getTime() - LOCKOUT_WINDOW_MS);
}

/** Count of failures matching `cond` inside the window `(cutoff, now]`. */
async function countWhere(cond: SQL, now: Date): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(authFailures)
    .where(and(cond, gt(authFailures.createdAt, windowStart(now))));
  return row?.value ?? 0;
}

/**
 * Вход закрыт, если в окне набралось: 5 ошибок с этого адреса для этого
 * логина, или 10 для этого логина с любых адресов, или 20 с этого адреса.
 */
async function lockedBy(key: LockoutKey, now: Date) {
  const ip = await countWhere(eq(authFailures.clientIp, key.clientIp), now);
  if (!key.email) return { locked: ip >= IP_LOCKOUT_THRESHOLD, failures: ip };
  const pair = await countWhere(
    // biome-ignore lint/style/noNonNullAssertion: and() of two clauses is defined
    and(
      eq(authFailures.clientIp, key.clientIp),
      eq(authFailures.email, key.email),
    )!,
    now,
  );
  const login = await countWhere(eq(authFailures.email, key.email), now);
  return {
    locked:
      pair >= LOCKOUT_THRESHOLD ||
      login >= LOGIN_LOCKOUT_THRESHOLD ||
      ip >= IP_LOCKOUT_THRESHOLD,
    failures: Math.max(pair, login, ip),
  };
}

/**
 * Auth lockout state machine backed by the `auth_failures` table. The window
 * is sliding and keyed by `(client_ip, email)`.
 */
export const lockoutService = {
  /**
   * Returns true when the request must be denied with HTTP 429 (see
   * {@link lockedBy} for the three thresholds).
   */
  async isLocked(key: LockoutKey, now: Date = new Date()): Promise<boolean> {
    return (await lockedBy(key, now)).locked;
  },

  /**
   * Records a failed authentication attempt. The failure row is inserted
   * before the threshold count is evaluated, so the inserted failure is
   * included in the decision (the 5th failure trips the gate on the same
   * request that recorded it).
   *
   * When the key becomes locked, a
   * single structured `auth_lockout` log line is emitted via the shared
   * winston logger. No per-window dedup is performed: duplicate log lines for
   * the 6th, 7th, … failure inside the same sliding window are intentional.
   * The gate decision itself is taken at the route via `isLocked` and is
   * unaffected by log-line cardinality.
   */
  async recordFailure(key: LockoutKey, now: Date = new Date()): Promise<void> {
    await db.insert(authFailures).values({
      email: key.email ?? null,
      clientIp: key.clientIp,
      createdAt: now,
    });
    // Перебор чужих логинов не должен раздувать таблицу: старое удаляется.
    await db
      .delete(authFailures)
      .where(
        lt(authFailures.createdAt, new Date(now.getTime() - KEEP_FAILURES_MS)),
      );

    const { locked, failures } = await lockedBy(key, now);
    if (!locked) {
      return;
    }

    logger.warn('auth_lockout', {
      category: 'security',
      eventType: 'auth_lockout',
      emailOrUserId: key.email ?? null,
      clientIp: key.clientIp,
      failures,
      windowMs: LOCKOUT_WINDOW_MS,
    });
  },

  /**
   * Clears recorded failures for the key on a successful login so the counter
   * resets and subsequent attempts start from zero. Deletes every row
   * matching the same predicate used by {@link isLocked}.
   */
  async recordSuccess(key: LockoutKey): Promise<void> {
    await db.delete(authFailures).where(failuresKeyCondition(key));
  },
};
