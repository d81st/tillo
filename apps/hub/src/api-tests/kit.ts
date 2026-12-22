/**
 * Общая подготовка интеграционных тестов API (src/api.test.ts): база на живой PostgreSQL, сервер Fastify как на проде,
 * сотрудники и помощники вызовов. Тесты модулей — в соседних файлах; они идут одним прогоном и в одном порядке
 * (api.test.ts), потому что опираются на общее состояние: открытую смену, остатки товаров, данные прошлых тестов.
 */
import { after, before, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createRpcClient } from '@tillo/rpc/client';
import type { ServerFns } from '../server-fns.js';

export const TEST_DB = process.env.TEST_DATABASE_URL;

/**
 * Тест с местом в общем прогоне. Файлы — по модулям, а выполняются тесты по номеру места: многие опираются на состояние,
 * оставленное раньше (открытая смена, остатки товаров, мастера салона для зарплаты, данные для проверок безопасности).
 * Новый тест — номер в нужном месте (между соседями есть запас) или следующий после последнего.
 */
type TestFn = () => Promise<void>;
type TestOptions = { skip?: string | boolean };
const queue: Array<{ order: number; name: string; options: TestOptions; fn: TestFn }> = [];
export function test(order: number, name: string, optionsOrFn: TestOptions | TestFn, maybeFn?: TestFn) {
  if (queue.some((t) => t.order === order)) throw new Error(`Место ${order} в прогоне уже занято: ${name}`);
  const [options, fn] = typeof optionsOrFn === 'function' ? [{}, optionsOrFn] : [optionsOrFn, maybeFn!];
  queue.push({ order, name, options, fn });
}
/** Зарегистрировать собранные тесты в порядке мест (внутри describe из api.test.ts) */
export function runTests() {
  for (const t of [...queue].sort((a, b) => a.order - b.order)) nodeTest(t.name, t.options, t.fn);
}

let server: Server;
export let base = '';
/** Суперпользователь: подготовка данных и проверки напрямую в базе */
export let pool: import('pg').Pool;
/** Пул приложения (роль tillo_app) */
export let appPool: import('pg').Pool;
export let owner = '';
export let admin = '';
export let operator = '';
export let productIds: number[] = [];

export async function api(method: string, path: string, body?: unknown, token = operator) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data: data as any };
}
/** Серверные функции (http/rpc.ts) — тем же клиентом, что у экранов; ошибка несёт status и body ({ error, code, field }) */
export type RpcFailure = Error & { status: number; body: { error: string; code?: string; field?: string } };
export const rpc = (token = operator, key?: string) =>
  createRpcClient<ServerFns>({
    url: `${base}/rpc`,
    fetch: (req) => {
      req.headers.set('Authorization', `Bearer ${token}`);
      if (key) req.headers.set('Idempotency-Key', key);
      return fetch(req);
    },
    toError: (f) => Object.assign(new Error(f.body.error), f) as RpcFailure,
  });
/** Отчёт и сводка: поля частей отраслей (срезы по точкам, выручка услуг, брони) сервер собирает по реестру модулей — проверки читают их как есть */
export const report = (token: string, input: Parameters<ReturnType<typeof rpc>['reports']['full']>[0] = {}) => rpc(token).reports.full(input) as Promise<any>;
export const summary = (token: string) => rpc(token).reports.summary() as Promise<any>;
/** Ошибка вызова функции или null, если вызов прошёл, — для проверок «чем отказал» (код, поле, текст) */
export const rpcError = (p: Promise<unknown>) => p.then(() => null, (e: RpcFailure) => e);
/** Вызов функции в форме старого api(): { status, data } — проверки «чем отказал» и ответ одной записью */
export const asApi = (p: Promise<unknown>) =>
  p.then(
    (data) => ({ status: 200, data: data as any }),
    (e: RpcFailure) => ({ status: e.status, data: e.body as any }),
  );
export const rpcFails = (status: number, code?: string, field?: string) => (e: RpcFailure) =>
  e.status === status && (code === undefined || e.body.code === code) && (field === undefined || e.body.field === field);
/**
 * Функция входа, как её зовёт браузер: свои заголовки (refresh-cookie, ключ кассы) и ответ целиком — код, Set-Cookie
 * и тело без обёртки oRPC (успех — результат, отказ — { error, code, field })
 */
export async function authFn(name: string, input: unknown = {}, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}/rpc/auth/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ json: input }) });
  const raw = (await res.json().catch(() => ({}))) as { json?: any };
  const data = res.ok ? raw.json : (raw.json?.data ?? { error: raw.json?.message });
  return { status: res.status, headers: res.headers, json: async () => data };
}
export async function ok(method: string, path: string, body?: unknown, token = operator) {
  const r = await api(method, path, body, token);
  assert.ok(r.status < 300, `${method} ${path} → ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}
/**
 * Подготовка теста: модули тестового бизнеса напрямую в базе. Тесты включают в нём разные отрасли как в песочнице,
 * а правила включения модулей (отдельный бизнес для чужой отрасли, зависимости, занятость) проверяют свои тесты.
 */
export async function setModules(modules: string[]) {
  await pool.query('UPDATE business_settings SET modules = $1 WHERE business_id = 1', [[...new Set(modules)]]);
}
/** Права «как до новых отраслей»: тесты фиксируют прошлое, права добавленных отраслей смотрит их описание */
const LEGACY_PERM_PREFIX = /^(debts|bar|bookings|cafe|delivery|expenses|hotel|kitchen|orders|payroll|reports|sales|salon|school|services|session|settings|shift|shop|staff|stations|tables|tournaments|visits|audit|discount)\./;
export const legacyPerm = (p: string) => LEGACY_PERM_PREFIX.test(p);
/** Запись эксперта автоэкспертизы для сотрудника с ролью «Эксперт» (создаётся при первом открытии списка экспертов) */
export const expertProfile = async (userId: number) => {
  await rpc(admin).expertise.experts.list({});
  return (await pool.query('SELECT id FROM expertise_experts WHERE user_id = $1', [userId])).rows[0].id as number;
};
/**
 * Первые полтора часа после полуночи по Ташкенту проверки «за сегодня» с событиями «40 минут назад» попадают во вчера:
 * это свойство теста, а не сервера. В это время такие проверки пропускаются, а не падают.
 */
export const nearMidnight = (() => {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).split(':').map(Number);
  return h * 60 + m < 90 ? 'сразу после полуночи по Ташкенту проверка «за сегодня» с событиями в прошлом нестабильна' : false;
})();
/** Сдвинуть старт сессии в прошлое, чтобы «наиграть» минуты */
export async function age(sessionId: number, minutes: number) {
  // +5 секунд запаса: иначе миллисекунды до закрытия дают ещё одну «начатую» минуту
  await pool.query(`UPDATE sessions SET started_at = now() - ($1 || ' minutes')::interval + interval '5 seconds' WHERE id = $2`, [String(minutes), sessionId]);
}


/** Сотрудник сменил пароль в тесте — дальше общий токен новый */
export function setAdmin(token: string) {
  admin = token;
}
export function setOperator(token: string) {
  operator = token;
}

/** База, сервер и вход трёх сотрудников — один раз на весь прогон */
export function setupApi() {
  before(async () => {
    // Схему готовит суперпользователь, а приложение ходит в базу ролью без привилегий — как в Supabase:
    // только так RLS действительно применяется и тесты проверяют изоляцию клубов
    const pg = (await import('pg')).default;
    pool = new pg.Pool({ connectionString: TEST_DB });
    await pool.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN CREATE ROLE tillo_app LOGIN; END IF;
    END $$`);
    await pool.query(`ALTER ROLE tillo_app LOGIN PASSWORD 'tillo_app_test'`);
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO tillo_app;');
    const { runMigrations } = await import('../db/migrate.js');
    await runMigrations(pool, () => {});
    const appUrl = new URL(TEST_DB!);
    appUrl.username = 'tillo_app';
    appUrl.password = 'tillo_app_test';

    process.env.FILES_DIR = (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'tillo-files-test-'));
    process.env.DATABASE_URL = appUrl.toString();
    process.env.DATABASE_SSL = 'false';
    process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
    process.env.AUTO_MIGRATE = 'false';
    process.env.SUPERADMIN_USERNAME = 'root';
    process.env.SUPERADMIN_PASSWORD = 'root-password-1';
    // Сообщения о сбоях: в тестах Telegram подменён, сеть не нужна
    process.env.ALERT_TELEGRAM_CHAT_ID = '-100777';
    const db = await import('../db/pool.js');
    appPool = db.pool;
    await (await import('../core/lib/isolation.js')).ensureSuperadmin(() => {});

    const bcrypt = (await import('bcryptjs')).default;
    const hash = await bcrypt.hash('secret1', 4);
    await pool.query(
      `INSERT INTO users (business_id, username, password_hash, full_name, role, discount_limit_pct) VALUES
       (1, 'owner', $1, 'Владелец', 'owner', 100), (1, 'adm', $1, 'Админ', 'admin', 100), (1, 'op', $1, 'Кассир', 'operator', 0)`,
      [hash],
    );
    await pool.query(
      `INSERT INTO stations (business_id, name, zone, hourly_rate, sort_order) VALUES
       (1, 'PS 1', 'PS', 30000, 1), (1, 'PS 2', 'PS', 30000, 2), (1, 'Бильярд 1', 'Бильярд', 40000, 3)`,
    );
    const p = await pool.query<{ id: number }>(
      `INSERT INTO products (business_id, name, price, cost_price, track_stock, stock_qty) VALUES
       (1, 'Cola', 10000, 6000, TRUE, 10), (1, 'Chips', 8000, 5000, TRUE, 1), (1, 'Water', 5000, 2000, FALSE, 0)
       RETURNING id`,
    );
    productIds = p.rows.map((r) => r.id);

    // Как на проде: тот же сервер Fastify (server.ts)
    const { createServer } = await import('../server.js');
    const fastify = createServer();
    await fastify.listen({ port: 0, host: '127.0.0.1' });
    server = fastify.server;
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    // Демо-бизнес наполняется функциями этого же сервера — его адрес в проверках случайный
    (await import('../core/demo/index.js')).setDemoBase(base);
    const login = async (u: string) =>
      (await loginToken({ username: u, password: 'secret1' }));
    owner = await login('owner');
    admin = await login('adm');
    operator = await login('op');
  });

  after(async () => {
    server?.close();
    await appPool?.end();
    await pool?.end();
  });
}

/** Вход по паролю в тестах: токен; вход с кодом из Telegram (глава 33) здесь не ждём */
export async function loginToken(input: { username: string; password: string }): Promise<string> {
  const r = await rpc('').auth.login(input);
  if ('twoStep' in r) throw new Error(`${input.username}: вход ждёт код из Telegram`);
  return r.token;
}
