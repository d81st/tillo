import type pg from 'pg';
import { pool } from '../../db/pool.js';

export type Db = pg.Pool | pg.PoolClient;

/** Выполнить функцию в транзакции */
export async function withTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Причина изменения для журнала долгов (триггеры читают app.reason).
 * Действует до конца текущей транзакции — вызывать внутри withTx.
 */
export async function setReason(db: Db, reason: string): Promise<void> {
  await db.query(`SELECT set_config('app.reason', $1, true)`, [reason.slice(0, 200)]);
}

export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
export const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
