import type pg from 'pg';
import { pool } from '../../db/pool.js';
import { markApplied } from './claim.js';

export type Db = pg.Pool | pg.PoolClient;

/** Две операции ждали друг друга (два кассира с одним клиентом) — база отменила одну из них целиком. Её можно просто повторить */
const COLLISION = new Set(['40P01', '40001']);
const ATTEMPTS = 4;

/**
 * Выполнить функцию в транзакции. При взаимной блокировке — ещё раз с начала: от первой попытки в базе ничего не осталось,
 * поэтому внутри fn — только работа с базой, а то, что видно снаружи (письмо, Telegram), — после withTx.
 */
export async function withTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await once(fn);
    } catch (err) {
      if (n >= ATTEMPTS || !COLLISION.has((err as { code?: string }).code ?? '')) throw err;
      await new Promise((r) => setTimeout(r, 10 * n + Math.random() * 30));
    }
  }
}

async function once<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await markApplied(client);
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
