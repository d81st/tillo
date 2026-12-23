import { AsyncLocalStorage } from 'node:async_hooks';
import type pg from 'pg';

/**
 * Ключ повтора текущего запроса — чтобы транзакция сама отметила его «операция записана» (withTx). Отметка и операция записываются
 * вместе: сервер упал между ними быть не может, и после перезапуска точно известно, проводить повтор или нет (учебник, глава 69).
 */
export interface CurrentClaim {
  businessId: number;
  userId: number;
  key: string;
}

const storage = new AsyncLocalStorage<CurrentClaim>();

/** Выполнить операцию, помня её ключ повтора (null — ключа нет) */
export const withClaim = <T>(claim: CurrentClaim | null, work: () => T): T => (claim ? storage.run(claim, work) : work());

/** Перед COMMIT: операция с этим ключом записана */
export async function markApplied(client: pg.PoolClient): Promise<void> {
  const c = storage.getStore();
  if (c) await client.query('UPDATE idempotency_keys SET applied_at = now() WHERE business_id = $1 AND user_id = $2 AND key = $3', [c.businessId, c.userId, c.key]);
}
