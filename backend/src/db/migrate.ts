import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { MODULES_DIR, SERVER_SRC } from '../paths.js';
import type pg from 'pg';

/** Миграции ядра (и все прошлые, до перехода на модули — 001…076) */
export const MIGRATIONS_DIR = join(SERVER_SRC, 'db', 'migrations');
/** Модули отраслей: у каждого свои миграции в <папка модуля>/migrations (ядро + модули, шаг 5) */
const INDUSTRIES_DIR = join(SERVER_SRC, 'industries');

/** Где искать миграции: ядро, отрасли в backend/src/industries и отрасли в одной папке modules/ */
export interface MigrationRoots {
  core: string;
  industries: string;
  modules?: string;
}
const ROOTS: MigrationRoots = { core: MIGRATIONS_DIR, industries: INDUSTRIES_DIR, modules: MODULES_DIR };

/** Произвольный ключ advisory-lock: два инстанса не накатят миграции одновременно */
const LOCK_KEY = 727_001;

const FILE = /^(\d+)_.+\.sql$/;

/** Папки миграций: ядро и папки migrations модулей отраслей (с подмодулями: club/sessions …) */
export function migrationDirs(roots: MigrationRoots = ROOTS): string[] {
  const dirs = [roots.core];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      if (e.name === 'migrations') dirs.push(join(dir, e.name));
      else walk(join(dir, e.name));
    }
  };
  walk(roots.industries);
  if (roots.modules) walk(roots.modules);
  return dirs;
}

/**
 * Все миграции по порядку номеров. Нумерация общая для ядра и модулей: новая миграция берёт следующий свободный
 * номер, где бы ни лежала, — поэтому порядок номеров и есть порядок зависимостей (модуль опирается на таблицы ядра
 * и модулей из своих requires, созданные раньше). Имя в _migrations — имя файла, как и раньше.
 */
export function listMigrations(roots: MigrationRoots = ROOTS): Array<{ name: string; sql: string; where: string }> {
  const found: Array<{ name: string; n: number; path: string; where: string }> = [];
  for (const dir of migrationDirs(roots)) {
    for (const name of readdirSync(dir)) {
      const m = FILE.exec(name);
      if (!m) continue;
      const where =
        dir === roots.core ? 'ядро' : roots.modules && dir.startsWith(roots.modules) ? `modules/${relative(roots.modules, dirname(dir))}` : relative(roots.industries, dirname(dir));
      found.push({ name, n: Number(m[1]), path: join(dir, name), where });
    }
  }
  const byNumber = new Map<number, string>();
  for (const f of found) {
    const other = byNumber.get(f.n);
    if (other) throw new Error(`Миграции с одним номером ${f.n}: ${other} и ${f.where}/${f.name} — дайте новой следующий свободный номер`);
    byNumber.set(f.n, `${f.where}/${f.name}`);
  }
  return found
    .sort((x, y) => x.n - y.n)
    .map((f) => ({ name: f.name, sql: readFileSync(f.path, 'utf8'), where: f.where }));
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
    if (pending.length) log(`Pending migrations: ${pending.map((m) => (m.where === 'ядро' ? m.name : `${m.where}/${m.name}`)).join(', ')}`);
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
        throw new Error(`Migration ${m.name} failed: ${msg}${hint}`, { cause: err });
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

// Запуск как скрипта: npm run db:migrate. Только сам файл миграций: в сборке одним файлом (dist/server.mjs) адрес этого
// кода совпадает с запущенным файлом сервера — без проверки имени сервер при старте вёл бы себя как этот скрипт
if (process.argv[1] && /[\\/]migrate\.(ts|js|mjs)$/.test(process.argv[1]) && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { pool } = await import('./pool.js');
  runMigrations(pool)
    .then(() => pool.end())
    .catch(async (err) => {
      console.error(err instanceof Error ? err.message : err);
      await pool.end();
      process.exit(1);
    });
}
