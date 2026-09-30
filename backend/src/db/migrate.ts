import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = join(here, 'migrations');

/** Произвольный ключ advisory-lock: два инстанса не накатят миграции одновременно */
const LOCK_KEY = 727_001;

export function listMigrations(): Array<{ name: string; sql: string }> {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(MIGRATIONS_DIR, name), 'utf8') }));
}

/**
 * Накатывает непримененные миграции по порядку, каждую в своей транзакции.
 * Возвращает имена применённых миграций.
 */
export async function runMigrations(pool: pg.Pool, log = console.log): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    // Таблицу учёта создаём, только если её нет: у роли приложения без права CREATE
    // даже CREATE TABLE IF NOT EXISTS падает с «permission denied for schema public»
    const exists = await client.query<{ t: string | null }>(`SELECT to_regclass('public._migrations')::text AS t`);
    if (!exists.rows[0].t) {
      await client.query(`
        CREATE TABLE _migrations (
          name       TEXT PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`);
    }
    const done = new Set(
      (await client.query<{ name: string }>('SELECT name FROM _migrations')).rows.map((r) => r.name),
    );
    const pending = listMigrations().filter((m) => !done.has(m.name));
    if (pending.length) log(`Pending migrations: ${pending.map((m) => m.name).join(', ')}`);
    for (const m of pending) {
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query('INSERT INTO _migrations (name) VALUES ($1)', [m.name]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        const msg = err instanceof Error ? err.message : String(err);
        const hint = /permission denied|must be owner/i.test(msg)
          ? ' — у пользователя базы нет прав на изменение схемы: примените миграцию от владельца таблиц (postgres), например в Supabase SQL Editor'
          : '';
        throw new Error(`Migration ${m.name} failed: ${msg}${hint}`);
      }
      applied.push(m.name);
      log(`Migration applied: ${m.name}`);
    }
    if (applied.length === 0) log('Migrations: database is up to date.');
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    client.release();
  }
  return applied;
}

// Запуск как скрипта: npm run db:migrate
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { pool } = await import('./pool.js');
  runMigrations(pool)
    .then(() => pool.end())
    .catch(async (err) => {
      console.error(err instanceof Error ? err.message : err);
      await pool.end();
      process.exit(1);
    });
}
