/**
 * Интеграционные тесты API на живой PostgreSQL.
 * Нужна отдельная (одноразовая!) база: TEST_DATABASE_URL=postgresql://... npm test
 * Без TEST_DATABASE_URL тесты пропускаются.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createRpcClient } from '@tillo/rpc/client';
import type { ServerFns } from './server-fns.js';

const TEST_DB = process.env.TEST_DATABASE_URL;

describe('API', { skip: !TEST_DB && 'TEST_DATABASE_URL не задан' }, () => {
  let server: Server;
  let base = '';
  /** Суперпользователь: подготовка данных и проверки напрямую в базе */
  let pool: import('pg').Pool;
  /** Пул приложения (роль tillo_app) */
  let appPool: import('pg').Pool;
  let owner = '';
  let admin = '';
  let operator = '';
  let productIds: number[] = [];

  async function api(method: string, path: string, body?: unknown, token = operator) {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data: data as any };
  }
  /** Серверные функции (http/rpc.ts) — тем же клиентом, что у экранов; ошибка несёт status и body ({ error, code, field }) */
  type RpcFailure = Error & { status: number; body: { error: string; code?: string; field?: string } };
  const rpc = (token = operator, key?: string) =>
    createRpcClient<ServerFns>({
      url: `${base}/rpc`,
      fetch: (req) => {
        req.headers.set('Authorization', `Bearer ${token}`);
        if (key) req.headers.set('Idempotency-Key', key);
        return fetch(req);
      },
      toError: (f) => Object.assign(new Error(f.body.error), f) as RpcFailure,
    });
  /** Ошибка вызова функции или null, если вызов прошёл, — для проверок «чем отказал» (код, поле, текст) */
  const rpcError = (p: Promise<unknown>) => p.then(() => null, (e: RpcFailure) => e);
  /** Вызов функции в форме старого api(): { status, data } — проверки «чем отказал» и ответ одной записью */
  const asApi = (p: Promise<unknown>) =>
    p.then(
      (data) => ({ status: 200, data: data as any }),
      (e: RpcFailure) => ({ status: e.status, data: e.body as any }),
    );
  const rpcFails = (status: number, code?: string, field?: string) => (e: RpcFailure) =>
    e.status === status && (code === undefined || e.body.code === code) && (field === undefined || e.body.field === field);
  async function ok(method: string, path: string, body?: unknown, token = operator) {
    const r = await api(method, path, body, token);
    assert.ok(r.status < 300, `${method} ${path} → ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
  /**
   * Подготовка теста: модули тестового бизнеса напрямую в базе. Тесты включают в нём разные отрасли как в песочнице,
   * а правила включения модулей (отдельный бизнес для чужой отрасли, зависимости, занятость) проверяют свои тесты.
   */
  async function setModules(modules: string[]) {
    await pool.query('UPDATE business_settings SET modules = $1 WHERE business_id = 1', [[...new Set(modules)]]);
  }
  /** Права «как до новых отраслей»: тесты фиксируют прошлое, права добавленных отраслей смотрит их описание */
  const LEGACY_PERM_PREFIX = /^(debts|bar|bookings|cafe|delivery|expenses|hotel|kitchen|orders|payroll|reports|sales|salon|school|services|session|settings|shift|shop|staff|stations|tables|tournaments|visits|audit|discount)\./;
  const legacyPerm = (p: string) => LEGACY_PERM_PREFIX.test(p);
  /** Запись эксперта автоэкспертизы для сотрудника с ролью «Эксперт» (создаётся при первом открытии списка экспертов) */
  const expertProfile = async (userId: number) => {
    await ok('GET', '/expertise/experts', undefined, admin);
    return (await pool.query('SELECT id FROM expertise_experts WHERE user_id = $1', [userId])).rows[0].id as number;
  };
  /**
   * Первые полтора часа после полуночи по Ташкенту проверки «за сегодня» с событиями «40 минут назад» попадают во вчера:
   * это свойство теста, а не сервера. В это время такие проверки пропускаются, а не падают.
   */
  const nearMidnight = (() => {
    const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).split(':').map(Number);
    return h * 60 + m < 90 ? 'сразу после полуночи по Ташкенту проверка «за сегодня» с событиями в прошлом нестабильна' : false;
  })();
  /** Сдвинуть старт сессии в прошлое, чтобы «наиграть» минуты */
  async function age(sessionId: number, minutes: number) {
    // +5 секунд запаса: иначе миллисекунды до закрытия дают ещё одну «начатую» минуту
    await pool.query(`UPDATE sessions SET started_at = now() - ($1 || ' minutes')::interval + interval '5 seconds' WHERE id = $2`, [String(minutes), sessionId]);
  }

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
    const { runMigrations } = await import('./db/migrate.js');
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
    const db = await import('./db/pool.js');
    appPool = db.pool;
    await (await import('./core/lib/isolation.js')).ensureSuperadmin(() => {});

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
    const { createServer } = await import('./server.js');
    const fastify = createServer();
    await fastify.listen({ port: 0, host: '127.0.0.1' });
    server = fastify.server;
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    const login = async (u: string) =>
      (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'secret1' }) })).json()).token;
    owner = await login('owner');
    admin = await login('adm');
    operator = await login('op');
  });

  after(async () => {
    server?.close();
    await appPool?.end();
    await pool?.end();
  });

  test('без открытой смены старт запрещён (NO_SHIFT)', async () => {
    const r = await asApi(rpc().club.sessions.start({ stationId: 1 }));
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'NO_SHIFT');
    await rpc().shifts.open({ cashStart: 100000 });
  });

  test('регресс: одна продажа из 3 позиций — сумма бара равна sales.total, а не утроена', async () => {
    const s = await rpc().club.sessions.start({ stationId: 1 });
    const sale = await ok('POST', '/sales', {
      sessionId: s.id,
      items: [
        { productId: productIds[0], qty: 1 },
        { productId: productIds[1], qty: 1 },
        { productId: productIds[2], qty: 1 },
      ],
    });
    assert.equal(sale.total, 23000);

    const preview = await rpc().club.sessions.preview({ id: s.id });
    assert.equal(preview.barAmount, 23000);
    assert.equal(preview.barItems.length, 3);
    assert.equal(preview.totalAmount, preview.amount + 23000);

    const stations = await rpc().club.stations.list();
    const st = stations.find((x) => x.id === 1)!;
    assert.equal(st.activeSession?.barAmount, 23000);

    await age(s.id, 60);
    const closed = await rpc().club.sessions.close({ id: s.id, settlement: { payments: [{ method: 'cash', amount: 30000 + 23000 }] }, });
    assert.equal(closed.barAmount, 23000);
    assert.equal(closed.amount, 30000);
    assert.equal(closed.totalAmount, 53000);
    assert.equal(closed.paymentMethod, 'cash');
  });

  test('склад: продажа списывает остаток, ноль не продаётся', async () => {
    const r = await api('POST', '/sales', { items: [{ productId: productIds[1], qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 8000 }] } });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'OUT_OF_STOCK');
    const { rows } = await pool.query('SELECT stock_qty FROM products WHERE id = $1', [productIds[0]]);
    assert.equal(rows[0].stock_qty, 9);
  });

  test('ключ повтора: тот же запрос с тем же ключом не проводит продажу второй раз', async () => {
    const send = async (key: string, body: unknown) => {
      const res = await fetch(base + '/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${operator}`, 'Idempotency-Key': key },
        body: JSON.stringify(body),
      });
      return { status: res.status, replayed: res.headers.get('Idempotent-Replayed'), data: (await res.json().catch(() => ({}))) as any };
    };
    const water = { items: [{ productId: productIds[2], qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 5000 }] } };
    const count = async () => Number((await pool.query(`SELECT count(*) FROM sales WHERE business_id = 1`)).rows[0].count);
    const before = await count();

    // Ответ не дошёл, кассир нажал ещё раз — тот же ответ, продажа одна
    const first = await send('key-sale-0001', water);
    assert.equal(first.status, 201, JSON.stringify(first.data));
    const again = await send('key-sale-0001', water);
    assert.equal(again.status, first.status);
    assert.equal(again.replayed, 'true');
    assert.deepEqual(again.data, first.data);
    assert.equal(await count(), before + 1);

    // Два нажатия одновременно: проведено одно, второе — «уже выполняется» или тот же ответ
    const both = await Promise.all([send('key-sale-0002', water), send('key-sale-0002', water)]);
    assert.deepEqual(both.map((r) => r.status).sort(), both.some((r) => r.status === 409) ? [201, 409] : [201, 201]);
    assert.equal(await count(), before + 2);

    // Тот же ключ с другой суммой — не повтор: ничего не проводим
    const other = await send('key-sale-0001', { ...water, items: [{ productId: productIds[2], qty: 2 }], settlement: { payments: [{ method: 'cash', amount: 10000 }] } });
    assert.equal(other.status, 422);
    assert.equal(other.data.code, 'IDEMPOTENCY_MISMATCH');
    assert.equal(await count(), before + 2);

    // Отказ не запоминается: тот же ключ после отказа проводит операцию заново
    const chips = { items: [{ productId: productIds[1], qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 8000 }] } };
    assert.equal((await send('key-sale-0003', chips)).data.code, 'OUT_OF_STOCK');
    assert.equal((await pool.query(`SELECT 1 FROM idempotency_keys WHERE key = 'key-sale-0003'`)).rowCount, 0);

    // Ключ живёт сутки: старый ключ — снова новая операция; плохой ключ — отказ
    await pool.query(`UPDATE idempotency_keys SET created_at = now() - interval '2 days' WHERE key = 'key-sale-0001'`);
    assert.equal((await send('key-sale-0001', water)).replayed, null);
    assert.equal(await count(), before + 3);
    assert.equal((await send('bad key!', water)).status, 400);
  });

  test('серверные функции (oRPC): вход, модуль, права, вход данных, контекст бизнеса, ключ повтора, живые темы', async () => {
    const { fn, openFn } = await import('./http/rpc.js');
    const { createRpcClient } = await import('@tillo/rpc/client');
    const { z } = await import('zod');
    const { query } = await import('./db/pool.js');
    const liveLib = await import('./core/live/index.js');
    let calls = 0;
    const fns = {
      t: {
        me: fn.route({ method: 'GET' }).handler(async ({ context }) => {
          // Запрос идёт в контексте бизнеса сотрудника (RLS): без него роль приложения не видит ни одной строки
          const { rows } = await query<{ name: string }>('SELECT name FROM stations ORDER BY id LIMIT 1');
          return { name: context.user.fullName, station: rows[0]?.name ?? null, at: new Date('2026-01-02T03:04:05Z') };
        }),
        add: fn
          .meta({ module: 'expenses', perms: ['expenses.manage'], live: ['expenses'] })
          .input(z.object({ amount: z.number().positive('Сумма должна быть больше нуля'), note: z.string().max(5) }))
          .handler(({ input }) => ({ n: ++calls, amount: input.amount })),
        salon: fn.meta({ module: 'salon' }).handler(() => 'салон'),
        fail: fn.handler((): never => {
          throw new (class extends Error {})('секрет сервера');
        }),
        ping: openFn.route({ method: 'GET' }).handler(() => 'pong'),
      },
    };
    const { createServer } = await import('./server.js');
    const app = createServer({ serverFns: fns });
    const url = `${await app.listen({ port: 0, host: '127.0.0.1' })}/api/rpc`;
    type Failure = Error & { status: number; body: { error: string; code?: string; field?: string } };
    const rpc = (token?: string, key?: string) =>
      createRpcClient<typeof fns>({
        url,
        fetch: (req) => {
          if (token) req.headers.set('Authorization', `Bearer ${token}`);
          if (key) req.headers.set('Idempotency-Key', key);
          return fetch(req);
        },
        toError: (f) => Object.assign(new Error(f.body.error), f) as Failure,
      });
    const fails = (status: number, code?: string, field?: string) => (e: Failure) =>
      e.status === status && (code === undefined || e.body.code === code) && (field === undefined || e.body.field === field);
    const mods = (await pool.query<{ modules: string[] }>('SELECT modules FROM business_settings WHERE business_id = 1')).rows[0].modules;
    await setModules([...mods.filter((m) => m !== 'salon'), 'expenses']);
    try {
      // Чтение: вход, контекст бизнеса, дата приходит датой
      const me = await rpc(operator).t.me();
      assert.equal(me.name, 'Кассир');
      assert.equal(me.station, 'PS 1');
      assert.ok(me.at instanceof Date);
      await assert.rejects(rpc().t.me(), fails(401, 'AUTH_REQUIRED'));
      assert.equal(await rpc().t.ping(), 'pong');

      // Права и модуль — те же ответы, что у адресов
      await assert.rejects(rpc(operator).t.add({ amount: 1, note: '' }), fails(403, 'FORBIDDEN'));
      await assert.rejects(rpc(admin).t.salon(), fails(403, 'MODULE_OFF'));

      // Неверный вход: 400 с полем; свой текст схемы — по-русски, стандартный текст zod — «Неверные данные»
      await assert.rejects(rpc(admin).t.add({ amount: -5, note: '' }), (e: Failure) => fails(400, 'VALIDATION', 'amount')(e) && e.message === 'Сумма должна быть больше нуля');
      await assert.rejects(rpc(admin).t.add({ amount: 5, note: 'слишком длинно' }), (e: Failure) => fails(400, 'VALIDATION', 'note')(e) && e.message === 'Неверные данные');
      assert.equal(calls, 0);

      // Чужая ошибка: 500 без подробностей
      await assert.rejects(rpc(admin).t.fail(), (e: Failure) => e.status === 500 && !e.message.includes('секрет'));

      // Изменение: живая тема после успеха; повтор с тем же ключом — тот же ответ без второго вызова
      const topics: string[] = [];
      const sub = liveLib.subscribe(1, undefined, (ev) => topics.push(...ev.topics));
      const first = await rpc(admin, 'rpc-key-0001').t.add({ amount: 7, note: '' });
      const again = await rpc(admin, 'rpc-key-0001').t.add({ amount: 7, note: '' });
      assert.deepEqual(again, first);
      assert.equal(calls, 1);
      await assert.rejects(rpc(admin, 'rpc-key-0001').t.add({ amount: 8, note: '' }), fails(422, 'IDEMPOTENCY_MISMATCH'));
      liveLib.flushLive();
      sub.unsubscribe();
      assert.ok(topics.includes('expenses'), `темы: ${topics.join(', ')}`);
      // Чтение ключ повтора не занимает
      await rpc(operator, 'rpc-key-0002').t.me();
      assert.equal((await pool.query(`SELECT 1 FROM idempotency_keys WHERE key = 'rpc-key-0002'`)).rowCount, 0);

      // Нет такой функции — 404
      const res = await fetch(`${url}/t/nope`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` }, body: '{}' });
      assert.equal(res.status, 404);
    } finally {
      await setModules(mods);
      await app.close();
    }
  });

  test('скидка: без права — 403; с правом — нужна причина и учитывается лимит', async () => {
    const s = await rpc().club.sessions.start({ stationId: 2 });
    await age(s.id, 60);
    const noPerm = await asApi(rpc().club.sessions.close({ id: s.id, settlement: { payments: [{ method: 'cash', amount: 27000 }] },
      discount: { percent: 10, reason: 'Постоянный' }, }));
    assert.equal(noPerm.status, 403);
    const noReason = await asApi(rpc(admin).club.sessions.close({ id: s.id, settlement: { payments: [] }, discount: { percent: 10, reason: '' } }));
    assert.equal(noReason.status, 400);
    assert.equal(noReason.data.field, 'discountReason');
    // смешанная оплата + остаток в долг; «Должники» и «Клиенты» узнают о долге с кассы сразу (живые данные)
    const liveLib = await import('./core/live/index.js');
    const me = await ok('GET', '/auth/me', undefined, admin);
    const liveTopics: string[] = [];
    const liveSub = liveLib.subscribe(me.businessId, undefined, (ev) => liveTopics.push(...ev.topics));
    const closed = await rpc(admin).club.sessions.close({
      id: s.id,
      settlement: { payments: [{ method: 'cash', amount: 10000 }, { method: 'card', amount: 10000 }], debt: { customerName: 'Равшан', phone: '+998 91 234 45 55' } },
      discount: { percent: 10, reason: 'Постоянный клиент' },
    });
    assert.equal(closed.discount, 3000);
    assert.equal(closed.totalAmount, 27000);
    assert.equal(closed.debtAmount, 7000);
    assert.equal(closed.paymentMethod, 'mixed');
    await new Promise((r) => setTimeout(r, 300));
    liveSub.unsubscribe();
    assert.ok(liveTopics.includes('debts') && liveTopics.includes('customers'), `темы: ${liveTopics.join(', ')}`);
  });

  test('оплата не сходится с суммой — ошибка, ничего не записано', async () => {
    const s = await rpc().club.sessions.start({ stationId: 2 });
    await age(s.id, 30);
    const r = await asApi(rpc().club.sessions.close({ id: s.id, settlement: { payments: [{ method: 'cash', amount: 1000 }] } }));
    assert.equal(r.status, 400);
    assert.equal(r.data.code, 'UNDERPAID');
    const still = await pool.query(`SELECT status FROM sessions WHERE id = $1`, [s.id]);
    assert.equal(still.rows[0].status, 'active');
    await rpc(admin).club.sessions.cancel({ id: s.id });
  });

  test('режим «по сумме» с предоплатой, пауза и продление', async () => {
    const q = await rpc().club.sessions.quote({ stationId: 2, mode: 'amount', amount: 15000 });
    assert.equal(q.plannedMinutes, 30);
    const s = await rpc().club.sessions.start({
      stationId: 2,
      mode: 'amount',
      amount: 15000,
      prepay: { payments: [{ method: 'card', amount: 15000 }] },
    });
    assert.equal(s.plannedMinutes, 30);
    assert.equal(s.paidAmount, 15000);
    await rpc().club.sessions.pause({ id: s.id });
    await rpc().club.sessions.resume({ id: s.id });
    const ext = await rpc().club.sessions.extend({ id: s.id, minutes: 30 });
    assert.equal(ext.plannedMinutes, 60);
    assert.equal(ext.fixedAmount, 30000);
    // 40 минут игры, из них 10 на паузе → 30 оплачиваемых, но куплено 60 минут за 30 000
    await pool.query(`UPDATE sessions SET started_at = now() - interval '40 minutes' + interval '5 seconds', paused_seconds = 600 WHERE id = $1`, [s.id]);
    const pv = await rpc().club.sessions.preview({ id: s.id });
    assert.equal(pv.minutes, 30);
    assert.equal(pv.amount, 30000);
    assert.equal(pv.remainingToPay, 15000);
    const closed = await rpc().club.sessions.close({ id: s.id, payRest: 'cash', billAt: pv.serverNow });
    assert.equal(closed.prepaid, 15000);
    assert.equal(closed.paidNow, 15000);
    assert.equal(closed.paymentMethod, 'mixed');
  });

  test('предоплата частью: внесли часть при старте, остаток — при закрытии', async () => {
    const start = (prepay: object) => asApi(rpc().club.sessions.start({ stationId: 2, mode: 'time', minutes: 60, prepay, prepayPartial: true }));
    // Часть — только деньгами, не больше стоимости и не ноль
    assert.equal((await start({ payments: [], debt: { customerName: 'Частичный' } })).data.field, 'prepay');
    assert.equal((await start({ payments: [{ method: 'cash', amount: 40000 }] })).data.field, 'prepay');
    assert.equal((await start({ payments: [] })).data.field, 'prepay');
    const r = await start({ payments: [{ method: 'cash', amount: 10000 }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const s = r.data;
    assert.equal(s.fixedAmount, 30000);
    assert.equal(s.paidAmount, 10000);
    assert.equal(s.remainingToPay, 20000);
    // Без части — как раньше: вся сумма или долг
    assert.equal((await asApi(rpc().club.sessions.start({ stationId: 3, mode: 'time', minutes: 60, prepay: { payments: [{ method: 'cash', amount: 10000 }] } }))).data.code, 'UNDERPAID');
    await pool.query(`UPDATE sessions SET started_at = now() - interval '60 minutes' + interval '5 seconds' WHERE id = $1`, [s.id]);
    const pv = await rpc().club.sessions.preview({ id: s.id });
    assert.equal(pv.remainingToPay, 20000);
    const closed = await rpc().club.sessions.close({ id: s.id, payRest: 'card', billAt: pv.serverNow });
    assert.equal(closed.prepaid, 10000);
    assert.equal(closed.paidNow, 20000);
    assert.equal(closed.paymentMethod, 'mixed');
  });

  test('досрочное завершение по факту и отмена ошибочного продления', async () => {
    const s = await rpc().club.sessions.start({ stationId: 2, mode: 'time', minutes: 60, prepay: { payments: [{ method: 'cash', amount: 30000 }] } });
    assert.equal(s.fixedAmount, 30000);
    // «+30 минут» по ошибке — убираем; купленное при старте убрать нельзя
    const ext = await rpc().club.sessions.extend({ id: s.id, minutes: 30 });
    assert.equal(ext.plannedMinutes, 90);
    assert.equal(ext.extendedMinutes, 30);
    const back = await rpc().club.sessions.unextend({ id: s.id, minutes: 30 });
    assert.equal(back.plannedMinutes, 60);
    assert.equal(back.fixedAmount, 30000);
    assert.equal(back.extendedMinutes, 0);
    assert.equal((await asApi(rpc().club.sessions.unextend({ id: s.id }))).data.code, 'NOTHING_TO_UNDO');
    const log = await pool.query(`SELECT action FROM audit_log WHERE entity_id = $1 AND action IN ('session.extend', 'session.unextend') ORDER BY id`, [s.id]);
    assert.deepEqual(log.rows.map((r) => r.action), ['session.extend', 'session.unextend']);

    // Сыграли 30 минут из 60 — досрочно платят по тарифу, лишняя предоплата возвращается
    await age(s.id, 30);
    const pv = await rpc().club.sessions.preview({ id: s.id });
    assert.equal(pv.amount, 30000);
    assert.equal(pv.earlyAmount, 15000);
    const closed = await rpc().club.sessions.close({ id: s.id, early: true, refundMethod: 'cash', billAt: pv.serverNow });
    assert.equal(closed.amount, 15000);
    assert.equal(closed.refund, 15000);
    const row = await pool.query(`SELECT early_finish, amount_final FROM sessions WHERE id = $1`, [s.id]);
    assert.equal(row.rows[0].early_finish, true);
    assert.equal(row.rows[0].amount_final, 15000);
    assert.equal((await pool.query(`SELECT 1 FROM audit_log WHERE entity_id = $1 AND action = 'session.early_finish'`, [s.id])).rowCount, 1);

    // Купленное время вышло — «досрочно» уже не применяется: обычный расчёт
    const s2 = await rpc().club.sessions.start({ stationId: 2, mode: 'time', minutes: 30, prepay: { payments: [{ method: 'cash', amount: 15000 }] } });
    await age(s2.id, 31);
    const pv2 = await rpc().club.sessions.preview({ id: s2.id });
    assert.equal(pv2.earlyAmount, null);
    const c2 = await rpc().club.sessions.close({ id: s2.id, early: true, payRest: 'cash', billAt: pv2.serverNow });
    assert.equal(c2.amount, 15500);
  });

  test('кассир видит свои смены и отчёт смены, но не чужие', async () => {
    const list = await rpc().shifts.list({ limit: 50 });
    const me = (await ok('GET', '/auth/me')).id;
    assert.ok(list.every((r) => r.openedById === me || r.closedById === me));
    const cur = await rpc().shifts.current();
    assert.ok(Array.isArray(cur.shift?.byStation));
    assert.ok(Array.isArray(cur.shift?.byStaff));
  });

  test('склад и бар: приход на склад, продажа только с бара, выдача не больше склада, выключение склада', async () => {
    const biz = await ok('GET', '/settings/business', undefined, owner);
    await ok('PUT', '/settings/business', { ...biz, separateWarehouse: true }, owner);
    const prod = await ok('POST', '/products', { name: 'Склад-тест', price: 5000, trackStock: true }, admin);
    // Кассир сам принимает приход — он идёт на склад; с бара продать нечего
    const got = await ok('POST', `/products/${prod.id}/stock`, { kind: 'in', qty: 10 });
    assert.deepEqual(got, { stockQty: 0, warehouseQty: 10 });
    const sell = (qty: number) => api('POST', '/sales', { items: [{ productId: prod.id, qty }], settlement: { payments: [{ method: 'cash', amount: 5000 * qty }] } });
    const none = await sell(1);
    assert.equal(none.data.code, 'OUT_OF_STOCK');
    assert.match(none.data.error, /на баре нет/);
    // Выдать больше, чем на складе, нельзя
    assert.equal((await api('POST', `/products/${prod.id}/stock`, { kind: 'to_bar', qty: 11 })).data.code, 'NOT_ENOUGH');
    assert.deepEqual(await ok('POST', `/products/${prod.id}/stock`, { kind: 'to_bar', qty: 3 }), { stockQty: 3, warehouseQty: 7 });
    assert.equal((await sell(4)).data.code, 'OUT_OF_STOCK');
    await ok('POST', '/sales', { items: [{ productId: prod.id, qty: 2 }], settlement: { payments: [{ method: 'cash', amount: 10000 }] } });
    assert.deepEqual(await ok('POST', `/products/${prod.id}/stock`, { kind: 'to_warehouse', qty: 1 }), { stockQty: 0, warehouseQty: 8 });
    // Списание — не больше, чем есть, и с причиной; всё видно владельцу в журнале
    assert.equal((await api('POST', `/products/${prod.id}/stock`, { kind: 'writeoff', qty: 9, location: 'warehouse', comment: 'Бой' })).data.code, 'NOT_ENOUGH');
    await ok('POST', `/products/${prod.id}/stock`, { kind: 'writeoff', qty: 1, location: 'warehouse', comment: 'Бой' });
    const log = await pool.query(`SELECT action FROM audit_log WHERE entity = 'product' AND entity_id = $1 ORDER BY id`, [prod.id]);
    assert.deepEqual(log.rows.map((r) => r.action), ['stock.in', 'stock.to_bar', 'stock.to_warehouse', 'stock.writeoff']);
    const moves = await ok('GET', `/products/${prod.id}/moves`);
    assert.ok(moves.some((m: any) => m.kind === 'to_bar' && m.location === 'warehouse' && m.qtyDelta === -3));
    // Склад выключили — остатки склада переезжают на бар
    await ok('PUT', '/settings/business', { ...biz, separateWarehouse: false }, owner);
    const p = (await ok('GET', '/products')).find((x: any) => x.id === prod.id);
    assert.equal(p.stockQty, 7);
    assert.equal(p.warehouseQty, 0);
    assert.equal((await api('POST', `/products/${prod.id}/stock`, { kind: 'to_bar', qty: 1 })).status, 400);
    // Отрицательный остаток больше не включить: продажа сверх бара запрещена всегда
    assert.equal((await sell(8)).data.code, 'OUT_OF_STOCK');
  });

  test('старт с опозданием: в пределах настройки, с причиной, без наложения на прошлую сессию, перенос и смену', async () => {
    const shiftRow = (await pool.query(`SELECT id, opened_at FROM shifts WHERE status = 'open' LIMIT 1`)).rows[0];
    await pool.query(`UPDATE shifts SET opened_at = now() - interval '3 hours' WHERE id = $1`, [shiftRow.id]);
    const st = await pool.query<{ id: number }>(
      `INSERT INTO stations (business_id, name, zone, hourly_rate, sort_order) VALUES
       (1, 'Late 1', 'PS', 60000, 50), (1, 'Late 2', 'PS', 60000, 51), (1, 'Late 3', 'PS', 60000, 52), (1, 'Late 4', 'PS', 60000, 53)
       RETURNING id`,
    );
    const [s1, s2, s3, s4] = st.rows.map((r) => r.id);
    const start = (body: { stationId: number } & Record<string, unknown>, token = operator) => asApi(rpc(token).club.sessions.start({ mode: 'unlimited', ...body }));
    try {
      // Причина обязательна; не больше, чем разрешил клуб (по умолчанию 30 мин); время считает сервер
      assert.equal((await start({ stationId: s1, lateMinutes: 20 })).data.field, 'lateReason');
      assert.equal((await start({ stationId: s1, lateMinutes: 40, lateReason: 'Забыл включить' })).data.code, 'LATE_TOO_LONG');
      assert.equal((await start({ stationId: s1, lateMinutes: 500, lateReason: 'Забыл включить' })).status, 400);
      const r = await start({ stationId: s1, lateMinutes: 20, lateReason: 'Забыл включить' });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.lateMinutes, 20);
      assert.equal(r.data.lateReason, 'Забыл включить');
      const ageMin = (Date.now() - new Date(r.data.startedAt).getTime()) / 60000;
      assert.ok(ageMin > 19.5 && ageMin < 21, String(ageMin));
      assert.ok(r.data.minutes >= 20);
      const log = await pool.query(`SELECT new_value, note FROM audit_log WHERE action = 'session.late_start' AND entity_id = $1`, [r.data.id]);
      assert.equal(log.rows[0].new_value.lateMinutes, 20);
      assert.equal(log.rows[0].note, 'Забыл включить');
      // «Отменить в первые 5 минут» — от настоящего нажатия «Старт», а не от времени «задним числом»
      await rpc().club.sessions.cancel({ id: r.data.id, reason: 'Ошиблись столом' });

      // Точка освободилась только что — назад на её прошлое время нельзя (иначе это время оплатят дважды)
      const overlap = await start({ stationId: s1, lateMinutes: 10, lateReason: 'Забыл включить' });
      assert.equal(overlap.data.code, 'LATE_OVERLAP');

      // С лимитом: опоздание меньше купленного; до конца остаётся недоигранное
      assert.equal((await start({ stationId: s2, mode: 'time', minutes: 15, lateMinutes: 20, lateReason: 'Не успел' })).data.field, 'lateMinutes');
      const lim = await start({ stationId: s2, mode: 'time', minutes: 60, lateMinutes: 20, lateReason: 'Не успел' });
      assert.equal(lim.status, 200, JSON.stringify(lim.data));
      assert.ok(lim.data.remainingSeconds > 39 * 60 && lim.data.remainingSeconds <= 40 * 60 + 5, String(lim.data.remainingSeconds));
      await rpc().club.sessions.cancel({ id: lim.data.id });

      // Сессию перенесли с точки — её время на старой точке тоже занято
      const moved = await rpc().club.sessions.start({ stationId: s3, mode: 'unlimited' });
      await rpc().club.sessions.move({ id: moved.id, stationId: s4 });
      assert.equal((await start({ stationId: s3, lateMinutes: 10, lateReason: 'Забыл включить' })).data.code, 'LATE_OVERLAP');
      await rpc().club.sessions.cancel({ id: moved.id });

      // Не раньше открытия смены
      await pool.query(`UPDATE shifts SET opened_at = now() - interval '5 minutes' WHERE id = $1`, [shiftRow.id]);
      const fresh = await pool.query<{ id: number }>(`INSERT INTO stations (business_id, name, zone, hourly_rate, sort_order) VALUES (1, 'Late 5', 'PS', 60000, 54) RETURNING id`);
      assert.equal((await start({ stationId: fresh.rows[0].id, lateMinutes: 15, lateReason: 'Забыл включить' })).data.code, 'LATE_BEFORE_SHIFT');

      // Клуб может выключить; значение настройки проверяется
      const bs = await ok('GET', '/settings/business', undefined, owner);
      const putBs = (patch: object) => api('PUT', '/settings/business', { name: bs.name, phone: '', address: '', openTime: bs.openTime, closeTime: bs.closeTime, ...patch }, owner);
      assert.equal((await putBs({ lateStartMaxMin: 500 })).data.field, 'lateStartMaxMin');
      assert.equal((await putBs({ lateStartMaxMin: 0 })).status, 200);
      assert.equal((await start({ stationId: fresh.rows[0].id, lateMinutes: 2, lateReason: 'Забыл включить' })).data.code, 'LATE_START_OFF');
      await putBs({ lateStartMaxMin: 30 });
      // Владелец время не запускает — и с опозданием тоже
      assert.equal((await start({ stationId: fresh.rows[0].id, lateMinutes: 2, lateReason: 'Забыл включить' }, owner)).status, 403);
    } finally {
      await pool.query(`UPDATE shifts SET opened_at = $1 WHERE id = $2`, [shiftRow.opened_at, shiftRow.id]);
      await pool.query(`UPDATE stations SET is_active = FALSE WHERE name LIKE 'Late %'`);
    }
  });

  test('перенос на занятую точку запрещён, на свободную — вместе с баром', async () => {
    const a = await rpc().club.sessions.start({ stationId: 1 });
    const b = await rpc().club.sessions.start({ stationId: 2 });
    const busy = await asApi(rpc().club.sessions.move({ id: a.id, stationId: 2 }));
    assert.equal(busy.status, 409);
    // Старый экран — номером сессии, новый — общим «за что» (ref): оба кладут товар в чек стола
    await ok('POST', '/sales', { sessionId: a.id, items: [{ productId: productIds[2], qty: 1 }] });
    await ok('POST', '/sales', { ref: { type: 'session', id: a.id }, items: [{ productId: productIds[2], qty: 1 }] });
    // В чек, которого нет у модулей, и в оплату с чеком одновременно — нельзя
    assert.equal((await api('POST', '/sales', { ref: { type: 'nope', id: a.id }, items: [{ productId: productIds[2], qty: 1 }] })).status, 400);
    assert.equal(
      (await api('POST', '/sales', { ref: { type: 'session', id: a.id }, settlement: { payments: [] }, items: [{ productId: productIds[2], qty: 1 }] })).status,
      400,
    );
    const listed = (await ok('GET', '/sales')).filter((x: any) => x.ref?.type === 'session' && x.ref.id === a.id);
    assert.equal(listed.length, 2);
    assert.equal(listed[0].refLabel, 'PS 1');
    const moved = await rpc().club.sessions.move({ id: a.id, stationId: 3 });
    assert.equal(moved.stationId, 3);
    assert.equal(moved.barAmount, 10000);
    const pv = await rpc().club.sessions.preview({ id: a.id });
    assert.equal(pv.barAmount, 10000);
    await rpc().club.sessions.close({ id: a.id, settlement: { payments: [{ method: 'cash', amount: pv.remainingToPay }] } });
    await rpc().club.sessions.cancel({ id: b.id });
  });

  test('долг: оплата частями по старшим долгам и списание', async () => {
    const debtors = await ok('GET', '/debts/debtors', undefined, owner);
    const rav = debtors.rows.find((d: any) => d.name === 'Равшан');
    assert.equal(rav.remaining, 7000);
    // Владелец не принимает оплату долга — это работа кассира или администратора
    assert.equal((await api('POST', `/debts/customers/${rav.customerId}/pay`, { amount: 5000, method: 'cash' }, owner)).status, 403);
    const over = await api('POST', `/debts/customers/${rav.customerId}/pay`, { amount: 8000, method: 'cash' }, admin);
    assert.equal(over.status, 400);
    const paid = await ok('POST', `/debts/customers/${rav.customerId}/pay`, { amount: 5000, method: 'cash' }, admin);
    assert.equal(paid.remaining, 2000);
    await pool.query(`UPDATE users SET writeoff_limit = 100000 WHERE username = 'adm'`);
    const wo = await ok('POST', `/debts/customers/${rav.customerId}/writeoff`, { reason: 'Уехал' }, admin);
    assert.equal(wo.writtenOff, 2000);
    const hist = await ok('GET', `/debts/customers/${rav.customerId}`, undefined, owner);
    assert.equal(hist.remaining, 0);
    assert.equal(hist.events.length, 3);
    // Погашение ждёт утверждения владельцем; кто принял — видно
    const pay = hist.events.find((e: any) => e.type === 'payment');
    assert.equal(pay.review.status, 'pending');
    assert.equal(pay.user, 'Админ');
    assert.equal((await ok('GET', '/summary', undefined, owner)).debts.unapprovedCount, 1);
    // Администратор утверждать не может, владелец — может
    assert.equal((await api('POST', '/debts/approvals/approve', { paymentIds: [pay.paymentId] }, admin)).status, 403);
    // Даже с правом утверждать своё погашение не утвердить и не оспорить — «четыре глаза»
    await pool.query(`UPDATE users SET permissions = '{"debts.approve": true}' WHERE username = 'adm'`);
    assert.equal((await api('POST', '/debts/approvals/approve', { paymentIds: [pay.paymentId] }, admin)).data.code, 'OWN_PAYMENT');
    assert.equal((await api('POST', `/debts/approvals/${pay.paymentId}/dispute`, { note: 'проверка' }, admin)).data.code, 'OWN_PAYMENT');
    await pool.query(`UPDATE users SET permissions = '{}' WHERE username = 'adm'`);
    const list = await ok('GET', '/debts/approvals', undefined, owner);
    assert.deepEqual(list.rows.map((r: any) => r.paymentId), [pay.paymentId]);
    assert.equal(list.rows[0].receivedBy, 'Админ');
    assert.equal((await ok('POST', '/debts/approvals/approve', { paymentIds: [pay.paymentId] }, owner)).approved, 1);
    const h2 = await ok('GET', `/debts/customers/${rav.customerId}`, undefined, owner);
    const pay2 = h2.events.find((e: any) => e.type === 'payment');
    assert.equal(pay2.review.status, 'approved');
    assert.equal(pay2.review.by, 'Владелец');
    assert.equal(pay2.canVoid, false);
    // Утверждённое окончательно: ни отменить через API, ни изменить в базе
    assert.equal((await api('POST', `/debts/payments/${pay.paymentId}/void`, { reason: 'тест' }, admin)).status, 400);
    await assert.rejects(pool.query(`UPDATE payments SET review_status = 'pending' WHERE id = $1`, [pay.paymentId]), /утверждено/);
  });

  test('расходы (серверные функции): права, запись в смену, список с отбором, удаление, живая тема, аудит', async () => {
    const shiftId = (await rpc().shifts.current()).shift!.id;
    const liveLib = await import('./core/live/index.js');
    const topics: string[] = [];
    const sub = liveLib.subscribe(1, undefined, (ev) => topics.push(...ev.topics));
    // Без права — 403; неверная сумма — 400 под полем, текстом схемы
    await assert.rejects(rpc(operator).expenses.create({ amount: 100, category: 'rent', paymentMethod: 'card' }), rpcFails(403, 'FORBIDDEN'));
    await assert.rejects(rpc(admin).expenses.create({ amount: 0, category: 'rent', paymentMethod: 'card' }), (e: RpcFailure) => rpcFails(400, 'VALIDATION', 'amount')(e) && e.message === 'Сумма должна быть больше нуля');
    // Запись: в открытую смену, комментарий без пробелов по краям
    const created = await rpc(admin).expenses.create({ amount: 1500, category: 'rent', paymentMethod: 'card', comment: '  Аренда  ' });
    assert.equal(created.shiftId, shiftId);
    const list = await rpc(admin).expenses.list({});
    const row = list.rows.find((r) => r.id === created.id)!;
    assert.equal(row.comment, 'Аренда');
    assert.equal(row.createdBy, 'Админ');
    assert.ok(row.createdAt instanceof Date, 'дата — датой');
    assert.equal(list.total, list.cash + list.card);
    assert.equal(list.card, list.rows.filter((r) => r.paymentMethod === 'card').reduce((a, r) => a + r.amount, 0));
    // Отбор по категории, способу оплаты и смене
    const rent = await rpc(owner).expenses.list({ category: 'rent' });
    assert.ok(rent.rows.length > 0 && rent.rows.every((r) => r.category === 'rent'));
    assert.deepEqual(rent.byCategory.map((c) => c.category), ['rent']);
    assert.ok((await rpc(admin).expenses.list({ method: 'cash' })).rows.every((r) => r.paymentMethod === 'cash'));
    assert.ok((await rpc(admin).expenses.list({ shiftId })).rows.some((r) => r.id === created.id));
    await assert.rejects(rpc(admin).expenses.list({ from: '19.12.2026' }), rpcFails(400, 'VALIDATION', 'from'));
    // Удаление мягкое и с аудитом; второй раз — 404
    assert.deepEqual(await rpc(admin).expenses.remove({ id: created.id }), { ok: true });
    assert.ok(!(await rpc(admin).expenses.list({})).rows.some((r) => r.id === created.id));
    await assert.rejects(rpc(admin).expenses.remove({ id: created.id }), rpcFails(404));
    const actions = (await pool.query(`SELECT action FROM audit_log WHERE entity = 'expense' AND entity_id = $1 ORDER BY id`, [created.id])).rows.map((r) => r.action);
    assert.deepEqual(actions, ['expense.create', 'expense.delete']);
    // Расход сданной смены не удаляется
    const closed = await pool.query<{ id: number }>(`SELECT id FROM shifts WHERE business_id = 1 AND status <> 'open' ORDER BY id LIMIT 1`);
    if (closed.rows[0]) {
      const old = await pool.query<{ id: number }>(`INSERT INTO expenses (business_id, amount, category, payment_method, comment, shift_id) VALUES (1, 700, 'other', 'cash', 'старое', $1) RETURNING id`, [closed.rows[0].id]);
      await assert.rejects(rpc(admin).expenses.remove({ id: old.rows[0].id }), (e: RpcFailure) => e.status === 400 && e.message === 'Расход уже вошёл в сданную смену');
      await pool.query('DELETE FROM expenses WHERE id = $1', [old.rows[0].id]);
    }
    liveLib.flushLive();
    sub.unsubscribe();
    assert.ok(topics.includes('expenses'), `темы: ${topics.join(', ')}`);
  });

  test('отчёт: каналы сходятся с выручкой, долгами и расходами', async () => {
    await rpc(admin).expenses.create({ amount: 4000, category: 'purchase', paymentMethod: 'cash', comment: 'Вода' });
    await rpc(owner).shifts.cashMovement({ kind: 'withdrawal', amount: 20000, comment: 'Инкассация' });
    const rep = await ok('GET', '/reports?shift=current', undefined, owner);
    const k = rep.kpi;
    // Выручка = оплаты сессий и бара (наличные + карта) + новые долги из сессий и бара
    const paidForSales = rep.cash.sessions + rep.cash.bar + rep.card.sessions + rep.card.bar + rep.cash.refunds + rep.card.refunds;
    assert.equal(k.revenue, paidForSales + rep.debts.issuedFromSessions + rep.debts.issuedFromBar);
    // Чистые наличные = наличные поступления − наличные расходы
    assert.equal(k.cashNet, rep.cash.totalIn - rep.cash.expenses);
    assert.equal(rep.cash.expenses, 4000);
    assert.equal(rep.debts.repaidCash, 5000);

    const sum = await ok('GET', '/summary');
    assert.equal(sum.shift.revenue, k.revenue);
    const shift = await rpc().shifts.current();
    assert.equal(shift.shift?.expectedCash, 100000 + rep.cash.totalIn - 4000 - 20000);
  });

  test('«только что» на пульте: последние события по модулям, новые сверху', async () => {
    const r = await ok('GET', '/reports/activity?limit=50', undefined, owner);
    assert.ok(r.rows.length > 0);
    const kinds = new Set(r.rows.map((x: any) => x.kind));
    assert.ok(kinds.has('start') && kinds.has('close'), [...kinds].join(','));
    const times = r.rows.map((x: any) => new Date(x.at).getTime());
    assert.deepEqual(times, [...times].sort((a, b) => b - a));
    const start = r.rows.find((x: any) => x.kind === 'start');
    assert.ok(start.place && start.by);
    // Лимит соблюдается, кривой лимит не ломает запрос
    assert.equal((await ok('GET', '/reports/activity?limit=2')).rows.length, 2);
    assert.ok(Array.isArray((await ok('GET', '/reports/activity?limit=abc')).rows));
  });

  test('быстрый поиск: клиенты, точки, сессия по номеру, товары; ввод не превращается в шаблон', async () => {
    const r = await ok('GET', '/search?q=PS', undefined, owner);
    assert.ok(r.stations.some((x: any) => x.name === 'PS 1'));
    assert.ok(r.products.length === 0 || r.products.every((x: any) => /ps/i.test(x.name)));
    const prod = await ok('GET', '/search?q=col');
    assert.ok(prod.products.some((x: any) => x.name === 'Cola'));
    // «%» и «_» ищутся как обычные символы, а не «что угодно»
    const wild = await ok('GET', '/search?q=%25%25', undefined, owner);
    assert.deepEqual([wild.customers.length, wild.stations.length, wild.products.length], [0, 0, 0]);
    const under = await ok('GET', '/search?q=__', undefined, owner);
    assert.deepEqual([under.customers.length, under.stations.length], [0, 0]);
    // Сессия по номеру
    const sid = (await pool.query(`SELECT id FROM sessions WHERE business_id = 1 ORDER BY id DESC LIMIT 1`)).rows[0].id;
    const byId = await ok('GET', `/search?q=%23${sid}`, undefined, owner);
    assert.equal(byId.sessions[0]?.id, sid);
    // Слишком короткий запрос — пусто; длинный обрезается, но не ломает запрос
    assert.deepEqual(await ok('GET', '/search?q=a'), { customers: [], stations: [], sessions: [], products: [] });
    assert.ok(Array.isArray((await ok('GET', `/search?q=${'я'.repeat(500)}`)).customers));
    // Без входа — нельзя
    assert.equal((await fetch(base + '/search?q=PS')).status, 401);
  });

  test('права: кассир не видит отчёты и не управляет сотрудниками', async () => {
    assert.equal((await api('GET', '/reports')).status, 403);
    assert.equal((await api('GET', '/users')).status, 403);
    assert.equal((await api('POST', '/products', { name: 'X', price: 1 })).status, 403);
  });

  test('сотрудники: нельзя снять с себя staff.manage и понизить последнего владельца', async () => {
    const list = await ok('GET', '/users', undefined, owner);
    const me = list.users.find((u: any) => u.username === 'owner');
    const r = await api('PUT', `/users/${me.id}`, { fullName: 'Владелец', role: 'admin', permissions: [] }, owner);
    assert.equal(r.status, 400);
    const opUser = list.users.find((u: any) => u.username === 'op');
    // Состав прав кассира по умолчанию (порядок — «ядро, потом модули», экран смотрит только «есть или нет»)
    assert.deepEqual([...opUser.permissions].filter(legacyPerm).sort(), ['session.start', 'session.close', 'bar.sell', 'shift.open', 'shift.close', 'bookings.manage', 'visits.manage', 'visits.pay', 'orders.manage', 'orders.pay', 'shop.manage', 'shop.pay', 'delivery.manage', 'hotel.manage', 'hotel.pay', 'tournaments.manage', 'school.manage', 'school.pay'].sort());

    // Администратор не выдаёт больше, чем есть у него, и не меняет администраторов (в том числе себя)
    const admUser = list.users.find((u: any) => u.username === 'adm');
    assert.equal((await api('PUT', `/users/${admUser.id}`, { fullName: 'Админ', role: 'admin', writeoffLimit: 99_000_000 }, admin)).status, 403);
    assert.equal((await api('POST', `/users/${admUser.id}/password`, { newPassword: 'other-pass-1' }, owner)).status, 200);
    admin = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'adm', password: 'other-pass-1' }) })).json()).token;
    const grant = await api('POST', '/users', { username: 'opx', password: 'opx-password', fullName: 'Кассир X', role: 'operator', permissions: ['session.start', 'debts.approve'] }, admin);
    assert.equal(grant.status, 403);
    assert.equal(grant.data.field, 'permissions');
    const big = await api('PUT', `/users/${opUser.id}`, { fullName: 'Кассир', role: 'operator', permissions: opUser.permissions, writeoffLimit: 99_000_000 }, admin);
    assert.equal(big.data.field, 'writeoffLimit');
    const ownerUser = list.users.find((u: any) => u.username === 'owner');
    assert.equal((await api('POST', `/users/${ownerUser.id}/password`, { newPassword: 'hacked-pass-1' }, admin)).status, 403);
    // Кассиром администратор управляет как прежде
    await ok('PUT', `/users/${opUser.id}`, { fullName: 'Кассир', role: 'operator', permissions: opUser.permissions }, admin);
  });

  test('смена не закрывается при активной сессии; закрытие считает расхождение', async () => {
    const s = await rpc().club.sessions.start({ stationId: 1 });
    await assert.rejects(rpc().shifts.close({ cashActual: 0 }), rpcFails(409, 'ACTIVE_SESSIONS'));
    await rpc().club.sessions.cancel({ id: s.id });
    // Кассир сам принимает товар на бар (без отдельного склада приход идёт прямо на бар)
    const bar0 = (await rpc().shifts.current()).shift!.barExpected![0];
    await ok('POST', `/products/${bar0.productId}/stock`, { kind: 'in', qty: 5 });
    const cur = (await rpc().shifts.current()).shift!;
    const barExpected = cur.barExpected!;
    // Ревизия бара обязательна: без пересчёта смену не сдать
    assert.ok(barExpected.length > 0);
    assert.equal((await rpcError(rpc().shifts.close({ cashActual: 0 })))?.body.field, 'barCount');
    // Отрицательный остаток по факту (товар по программе в минусе) — понятная причина, а не «укажите наличные»
    const neg = (await rpcError(rpc().shifts.close({ cashActual: 0, barCount: [{ productId: 1, actual: -1 }] })))!;
    assert.deepEqual([neg.status, neg.body.field], [400, 'barCount']);
    assert.match(neg.body.error, /меньше нуля/);
    // Одного товара на баре оказалось на 1 меньше — недостача по цене продажи, остаток бара становится фактическим
    const first = barExpected.find((r) => r.productId === bar0.productId)!;
    const rest = barExpected.filter((r) => r.productId !== bar0.productId);
    const barCount = [{ productId: first.productId, actual: first.expected - 1 }, ...rest.map((r) => ({ productId: r.productId, actual: r.expected }))];
    const closed = await rpc().shifts.close({ cashActual: cur.expectedCash - 1000, barCount });
    assert.equal(closed.status, 'closed');
    assert.equal(closed.discrepancy, -1000);
    assert.equal(closed.barShortage, first.price);
    assert.equal(closed.barRevision!.find((r) => r.productId === first.productId)!.actual, first.expected - 1);
    const after = await pool.query(`SELECT stock_qty FROM products WHERE id = $1`, [first.productId]);
    assert.equal(after.rows[0].stock_qty, first.expected - 1);
    assert.equal((await pool.query(`SELECT 1 FROM stock_moves WHERE product_id = $1 AND kind = 'revision' AND qty_delta = -1`, [first.productId])).rowCount, 1);
    // Свою смену не принять: кассиру с правом приёма — отказ; принимает другой человек
    await pool.query(`UPDATE users SET permissions = '{"shift.confirm": true}' WHERE username = 'op'`);
    await assert.rejects(rpc().shifts.confirm({ id: closed.id }), rpcFails(403, 'OWN_SHIFT'));
    await pool.query(`UPDATE users SET permissions = '{}' WHERE username = 'op'`);
    const confirmed = await rpc(owner).shifts.confirm({ id: closed.id });
    assert.equal(confirmed.status, 'confirmed');
    // Принятая смена окончательна
    await assert.rejects(rpc(owner).shifts.confirm({ id: closed.id, cashActual: 0 }), rpcFails(409, 'SHIFT_CONFIRMED'));
  });

  test('передача смены: чек-листы из настроек, записка следующей смене, лишние пункты отбрасываются', async () => {
    const biz = await ok('GET', '/settings/business', undefined, owner);
    const put = (extra: object) => api('PUT', '/settings/business', { ...biz, ...extra }, owner);
    assert.equal((await put({ checklistOpen: Array.from({ length: 21 }, (_, i) => `пункт ${i}`) })).status, 400);
    assert.equal((await put({ checklistOpen: ['x'.repeat(81)] })).status, 400);
    assert.equal((await api('PUT', '/settings/business', { ...biz, checklistOpen: ['a'] })).status, 403, 'кассир не меняет настройки');
    await ok('PUT', '/settings/business', { ...biz, checklistOpen: ['Проверить джойстики', 'Пересчитать кассу'], checklistClose: ['Протереть столы'] }, owner);

    const h0 = await rpc().shifts.handover();
    assert.deepEqual(h0.checklistOpen, ['Проверить джойстики', 'Пересчитать кассу']);

    const opened = await rpc().shifts.open({ cashStart: 0, checklist: ['Пересчитать кассу', 'Чужой пункт', '<b>взлом</b>'] });
    assert.deepEqual(opened.checklist.open, ['Пересчитать кассу']);
    assert.deepEqual((await ok('GET', '/summary')).shift.checklist, { done: 1, total: 2 }, 'пульт видит отметки чек-листа');
    const note = 'PS 3 — сломан джойстик. <script>alert(1)</script>';
    await assert.rejects(rpc().shifts.close({ cashActual: 0, handoverNote: 'я'.repeat(1001) }), rpcFails(400, 'VALIDATION', 'handoverNote'));
    const barCount = (await rpc().shifts.current()).shift!.barExpected!.map((r) => ({ productId: r.productId, actual: r.expected }));
    const closed = await rpc().shifts.close({ cashActual: 0, handoverNote: note, checklist: ['Протереть столы', 'Протереть столы', 'Нет такого'], barCount });
    assert.equal(closed.barShortage, 0);
    assert.deepEqual(closed.checklist, { open: ['Пересчитать кассу'], close: ['Протереть столы'] });
    assert.equal(closed.handoverNote, note);

    // Следующий кассир видит записку как есть (это просто текст — на экране он экранируется)
    const h1 = await rpc().shifts.handover();
    assert.equal(h1.note?.text, note);
    assert.equal(h1.note?.shiftId, closed.id);
    assert.ok(h1.note?.closedAt instanceof Date, 'дата — датой');
    await ok('PUT', '/settings/business', { ...biz, checklistOpen: [], checklistClose: [] }, owner);
  });

  test('объявления: пишет и снимает владелец, читают все; лимиты и срок', async () => {
    const ann = (t = operator) => rpc(t).pult.announcements;
    await assert.rejects(ann().create({ text: 'Кассир не пишет' }), rpcFails(403));
    await assert.rejects(ann(owner).create({ text: '   ' }), (e: RpcFailure) => rpcFails(400, 'VALIDATION', 'text')(e) && e.message === 'Напишите текст объявления');
    await assert.rejects(ann(owner).create({ text: 'я'.repeat(501) }), rpcFails(400, 'VALIDATION', 'text'));
    await assert.rejects(ann(owner).create({ text: 'ok', days: 31 }), rpcFails(400, 'VALIDATION', 'days'));
    const a = await ann(owner).create({ text: 'С понедельника PS 5 — 20 000/час', days: 7 });
    assert.ok(a.expiresAt instanceof Date && a.createdAt instanceof Date, 'даты — датами');
    const list = await ann().list();
    assert.ok(list.rows.some((r) => r.id === a.id && r.text.startsWith('С понедельника')));
    // Истёкшее не показывается
    const old = await ann(owner).create({ text: 'Старое' });
    await pool.query(`UPDATE announcements SET expires_at = now() - interval '1 minute' WHERE id = $1`, [old.id]);
    assert.ok(!(await ann().list()).rows.some((r) => r.id === old.id));
    // Снять может только владелец; снятое пропадает, повторно — 404; в базе остаётся с отметкой
    await assert.rejects(ann().remove({ id: a.id }), rpcFails(403));
    assert.deepEqual(await ann(owner).remove({ id: a.id }), { ok: true });
    await assert.rejects(ann(owner).remove({ id: a.id }), rpcFails(404));
    assert.ok(!(await ann().list()).rows.some((r) => r.id === a.id));
    assert.ok((await pool.query('SELECT deleted_at FROM announcements WHERE id = $1', [a.id])).rows[0].deleted_at);
    // Роль приложения не может удалить запись физически
    await assert.rejects(appPool.query('DELETE FROM announcements WHERE id = $1', [a.id]));
  });

  test('безопасность: health/db не раскрывает детали, пароль сотрудника — минимум 8 символов', async () => {
    const hr = await fetch(base + '/health/db');
    assert.match(hr.headers.get('permissions-policy') ?? '', /camera=\(self\), microphone=\(\)/);
    const h = await hr.json();
    assert.deepEqual(h, { ok: true });
    const short = await api('POST', '/users', { username: 'shortpw', password: '1234567', fullName: 'Тест', role: 'operator' }, owner);
    assert.equal(short.status, 400);
    const self = await api('POST', '/auth/change-password', { currentPassword: 'secret1', newPassword: '1234567' }, owner);
    assert.equal(self.status, 400);
    const big = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'x'.repeat(300_000), password: 'x' }) });
    assert.equal(big.status, 413);
    // Неверная дата в фильтре — 400, а не ошибка сервера
    assert.equal((await asApi(rpc(owner).club.sessions.history({ from: 'abc' }))).status, 400);
  });
  test('владелец не запускает и не останавливает время, не ведёт сессии — только наблюдает', async () => {
    const start = await asApi(rpc(owner).club.sessions.start({ stationId: 3 }));
    assert.equal(start.status, 403);
    // Смену открывает и сдаёт кассир, бар продаёт кассир — владелец только проверяет
    await assert.rejects(rpc(owner).shifts.open({ cashStart: 0 }), rpcFails(403));
    await rpc().shifts.open({ cashStart: 0 });
    await assert.rejects(rpc(owner).shifts.close({ cashActual: 0 }), rpcFails(403));
    assert.equal((await api('POST', '/sales', { items: [{ productId: productIds[2], qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 5000 }] } }, owner)).status, 403);
    // Сотрудника с открытой сменой не отключить — смена осталась бы ничьей
    const opId = (await pool.query(`SELECT id FROM users WHERE username = 'op'`)).rows[0].id;
    assert.equal((await api('POST', `/users/${opId}/active`, { isActive: false }, owner)).data.code, 'SHIFT_OPEN');
    const s = await rpc().club.sessions.start({ stationId: 3 });
    // Точку с идущей сессией не выключить
    const st3 = (await rpc(admin).club.stations.list()).find((x) => x.id === 3)!;
    const off = await rpcError(rpc(admin).club.stations.save({ id: 3, name: st3.name, zone: st3.zone, hourlyRate: st3.hourlyRate, groupEnabled: false, isActive: false, sortOrder: st3.sortOrder, icon: st3.icon }));
    assert.equal(off?.body.code, 'ACTIVE_SESSIONS');
    await age(s.id, 30);
    assert.equal((await asApi(rpc(owner).club.sessions.pause({ id: s.id }))).data.code, 'OWNER_NO_SESSIONS');
    assert.equal((await asApi(rpc(owner).club.sessions.cancel({ id: s.id, reason: 'тест' }))).data.code, 'OWNER_NO_SESSIONS');
    // Аварийной остановки владельцем больше нет — останавливает администратор или кассир
    assert.equal((await asApi(rpc(owner).club.sessions.close({ id: s.id, payRest: 'cash', emergencyReason: 'Поломка приставки' }))).status, 403);
    // Скидки, расходы, отмена операций, приход товара — тоже не владелец
    const me = await ok('GET', '/auth/me', undefined, owner);
    for (const perm of ['session.close', 'session.void', 'discount.apply', 'expenses.manage', 'bar.sell', 'sales.refund', 'visits.manage']) {
      assert.ok(!me.permissions.includes(perm), `у владельца нет ${perm}`);
    }
    for (const perm of ['reports.view', 'audit.view', 'staff.manage', 'settings.manage', 'shift.confirm', 'debts.approve', 'bar.manage']) {
      assert.ok(me.permissions.includes(perm), `у владельца есть ${perm}`);
    }
    assert.equal((await api('POST', '/products/receipts', { items: [{ productId: productIds[2], qty: 1, unitCost: 1000 }] }, owner)).data.code, 'OWNER_HANDS_OFF');
    const closed = await rpc(admin).club.sessions.close({ id: s.id, payRest: 'cash' });
    assert.equal(closed.totalAmount, 20000);
  });
  test('автоэкспертиза: новая отрасль подключается без правок ядра — дела, эксперт видит своё, оплата в кассу и выручку, выдача после оплаты', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    // Модуль включается прямо в настройках бизнеса: список модулей в базе больше не переписывается под каждую отрасль
    await setModules([...mods, 'expertise']);
    try {
      assert.ok((await ok('GET', '/auth/me', undefined, admin)).modules.includes('expertise'));
      const loginAs = async (u: string, pw: string) =>
        (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: pw }) })).json()).token;
      const ex1 = await ok('POST', '/users', { username: 'exp1', password: 'expert-pass-1', fullName: 'Эксперт Один', role: 'master' }, admin);
      const ex2 = await ok('POST', '/users', { username: 'exp2', password: 'expert-pass-2', fullName: 'Эксперт Два', role: 'master' }, admin);
      // Заполняет дело целиком (данные заключения, владелец, фото) — чтобы проверять переходы статусов
      const fillCase = async (id: number) => {
        const details = { carColor: 'Белый', bodyType: 'Седан', techPassport: 'AAF 0123456', techPassportPlace: 'ГАИ', odometerStatus: 'Исправен', transmissionType: 'МКПП', productionStatus: 'В производстве', analogs: [1, 2, 3].map(() => ({ mileage: 100_000, price: 80_000_000, source: '' })), factoryPrice: 150_000_000, bargainPct: 95, carClass: 'B', hourlyRate: 120_000, damages: [{ part: 'Бампер', damage: 'Трещина' }], works: [{ name: 'Ремонт бампера', kind: 'repair', hours: 1, qty: 1, normN: null, price: 120_000 }] };
        await pool.query(`UPDATE expertise_cases SET details = $2::jsonb, owner_name = 'Иванов Иван' WHERE id = $1`, [id, JSON.stringify(details)]);
        await pool.query(
          `INSERT INTO files (business_id, ref_type, ref_id, name, mime, size, sha256, storage_key) SELECT business_id, 'expertise_case', id, 'f.jpg', 'image/jpeg', 1000, repeat('a', 64), 'test/f' FROM expertise_cases WHERE id = $1 ON CONFLICT DO NOTHING`,
          [id],
        );
      };
      const exp1 = await loginAs('exp1', 'expert-pass-1');
      const exp2 = await loginAs('exp2', 'expert-pass-2');
      const me1 = await ok('GET', '/auth/me', undefined, exp1);
      assert.ok(me1.permissions.includes('expertise.own') && !me1.permissions.includes('expertise.manage') && !me1.permissions.includes('expertise.pay'));
      assert.deepEqual((await ok('GET', '/expertise/experts', undefined, admin)).map((e: { id: number }) => e.id).sort(), [await expertProfile(ex1.id), await expertProfile(ex2.id)].sort());

      const body = { carModel: 'Chevrolet Malibu', carYear: 2019, plate: 'o 123 aa', vin: 'KL1ZA11AAKB000123'.slice(0, 17), mileage: 84000, purpose: 'ДТП', fee: 100_000, receivedOn: '2026-12-05', number: '05-1/12/07', customerName: 'Клиент Эксперт', phone: '+998 90 800 00 01', expertId: await expertProfile(ex1.id) };
      // Проверка ввода: VIN, эксперт — не мастер, права
      assert.equal((await api('POST', '/expertise/cases', { ...body, vin: 'BADVIN' }, admin)).data.field, 'vin');
      assert.equal((await api('POST', '/expertise/cases', { ...body, expertId: 999_999 }, admin)).data.field, 'expertId');
      assert.equal((await api('POST', '/expertise/cases', body, exp1)).status, 403);
      const made = await ok('POST', '/expertise/cases', body, admin);
      assert.equal(made.plate, 'O 123 AA', 'не по форматам Узбекистана — «другой формат»: заглавные, пробелы как ввели');
      assert.equal(made.expertName, 'Эксперт Один');
      assert.equal(made.status, 'new');
      assert.equal((await api('POST', '/expertise/cases', body, admin)).data.code, 'DUPLICATE');

      // Эксперт видит только свои дела; чужой эксперт — ни списком, ни статусом
      const mine = await ok('GET', '/expertise/cases', undefined, exp1);
      assert.equal(mine.mineOnly, true);
      assert.deepEqual(mine.cases.map((c: { id: number }) => c.id), [made.id]);
      assert.equal(mine.unpaid, 0, 'деньги эксперту не показываем');
      assert.equal((await ok('GET', '/expertise/cases', undefined, exp2)).cases.length, 0);
      assert.equal((await api('POST', `/expertise/cases/${made.id}/status`, { status: 'inspection' }, exp2)).status, 404);
      assert.equal((await api('PUT', `/expertise/cases/${made.id}`, body, exp1)).status, 403);
      assert.equal((await api('POST', `/expertise/cases/${made.id}/pay`, { amount: 1000, payments: [{ method: 'cash', amount: 1000 }] }, exp1)).status, 403);
      // Эксперт отмечает ход работы, но не выдачу
      assert.equal((await ok('POST', `/expertise/cases/${made.id}/status`, { status: 'inspection' }, exp1)).status, 'inspection');
      assert.equal((await api('POST', `/expertise/cases/${made.id}/status`, { status: 'issued' }, exp1)).status, 403);
      // «Готово» — только когда заключение заполнено: пустое дело отметить нельзя, ответ называет, чего не хватает
      const notDone = await api('POST', `/expertise/cases/${made.id}/status`, { status: 'ready' }, exp1);
      assert.equal(notDone.status, 409);
      assert.equal(notDone.data.code, 'NOT_COMPLETE');
      assert.match(notDone.data.error, /Заключение заполнено не полностью.*Цвет/);
      const d0 = await ok('GET', `/expertise/cases/${made.id}`, undefined, exp1);
      assert.ok(d0.missing.some((m: { key: string; tab: string }) => m.key === 'photos' && m.tab === 'photos'));
      assert.ok(d0.missing.some((m: { key: string }) => m.key === 'damages'));
      await fillCase(made.id);
      assert.deepEqual((await ok('GET', `/expertise/cases/${made.id}`, undefined, exp1)).missing, []);
      await ok('POST', `/expertise/cases/${made.id}/status`, { status: 'ready' }, exp1);
      // Выдать без оплаты нельзя
      assert.equal((await api('POST', `/expertise/cases/${made.id}/status`, { status: 'issued' }, admin)).data.code, 'UNPAID_ISSUE');

      // Оплата — в смену, в общую кассу и в выручку отрасли; больше остатка нельзя; сумма дела не меньше оплаченного
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
      const before = await ok('GET', '/reports?period=today', undefined, owner);
      const p1 = await ok('POST', `/expertise/cases/${made.id}/pay`, { amount: 40_000, payments: [{ method: 'cash', amount: 40_000 }] }, admin);
      assert.equal(p1.settled, 40_000);
      assert.equal((await api('POST', `/expertise/cases/${made.id}/pay`, { amount: 70_000, payments: [{ method: 'cash', amount: 70_000 }] }, admin)).data.field, 'amount');
      assert.equal((await api('PUT', `/expertise/cases/${made.id}`, { ...body, fee: 30_000 }, admin)).data.field, 'fee');
      assert.equal((await api('POST', `/expertise/cases/${made.id}/status`, { status: 'cancelled' }, admin)).data.code, 'HAS_PAYMENTS');
      await ok('POST', `/expertise/cases/${made.id}/pay`, { amount: 60_000, payments: [{ method: 'card', amount: 60_000 }] }, admin);
      const after = await ok('GET', '/reports?period=today', undefined, owner);
      assert.equal((after.cash.expertise ?? 0) - (before.cash.expertise ?? 0), 40_000, 'наличные — строка кассы отрасли');
      assert.equal((after.card.expertise ?? 0) - (before.card.expertise ?? 0), 60_000, 'карта — тоже по строке отрасли');
      assert.equal((after.directions.expertiseRevenue ?? 0) - (before.directions.expertiseRevenue ?? 0), 100_000);
      const pay = (await pool.query(`SELECT source, ref_type, ref_id, SUM(amount)::int AS total FROM payments WHERE ref_type = 'expertise_case' AND ref_id = $1 GROUP BY 1, 2, 3`, [made.id])).rows[0];
      assert.deepEqual([pay.source, pay.ref_type, pay.total], ['expertise', 'expertise_case', 100_000]);

      // Часть суммы — в долг: клиенту записывается долг дела, дело считается оплаченным, выдать можно
      const withDebt = await ok('POST', '/expertise/cases', { ...body, number: '05-2/12/07', plate: 'O456AA', fee: 50_000 }, admin);
      const pd = await ok('POST', `/expertise/cases/${withDebt.id}/pay`, { amount: 50_000, payments: [{ method: 'cash', amount: 10_000 }], debt: { customerId: withDebt.customerId, reason: 'Заключение' } }, admin);
      assert.equal(pd.settled, 50_000);
      const dbt = (await pool.query(`SELECT amount::int AS amount, source, ref_type FROM debts WHERE ref_type = 'expertise_case' AND ref_id = $1`, [withDebt.id])).rows[0];
      assert.deepEqual([dbt.amount, dbt.source, dbt.ref_type], [40_000, 'expertise', 'expertise_case']);
      await fillCase(withDebt.id);
      assert.equal((await ok('POST', `/expertise/cases/${withDebt.id}/status`, { status: 'issued' }, admin)).status, 'issued');

      // Теперь выдать можно; закрытое дело не меняется
      const issued = await ok('POST', `/expertise/cases/${made.id}/status`, { status: 'issued' }, admin);
      assert.equal(issued.status, 'issued');
      assert.ok(issued.issuedAt);
      assert.equal((await api('PUT', `/expertise/cases/${made.id}`, body, admin)).data.code, 'CLOSED');
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'expertise.pay' AND entity_id = $1`, [made.id])).rowCount);

      // Поиск по госномеру и клиенту; чужой бизнес и выключенный модуль
      assert.equal((await ok('GET', '/expertise/cases?q=o123', undefined, admin)).cases.length, 1);
      assert.equal((await ok('GET', '/expertise/cases?q=%25', undefined, admin)).cases.length, 0);
      await setModules(mods);
      assert.equal((await api('GET', '/expertise/cases', undefined, admin)).data.code, 'MODULE_OFF');
    } finally {
      await setModules(mods);
    }
  });
  test('автоэкспертиза: данные заключения — частичное сохранение, суммы по нормам считает сервер, итоги из общих формул, права эксперта, нормы времени', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    try {
      const loginAs = async (u: string, pw: string) =>
        (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: pw }) })).json()).token;
      const ex = await ok('POST', '/users', { username: 'det1', password: 'detail-pass-1', fullName: 'Эксперт Данные', role: 'master' }, admin);
      await ok('POST', '/users', { username: 'det2', password: 'detail-pass-2', fullName: 'Эксперт Чужой Д', role: 'master' }, admin);
      const exp1 = await loginAs('det1', 'detail-pass-1');
      const exp2 = await loginAs('det2', 'detail-pass-2');
      const made = await ok('POST', '/expertise/cases', { carModel: 'Chevrolet Malibu', carYear: 2022, plate: '01D001AA', fee: 0, receivedOn: '2026-12-05', expertId: await expertProfile(ex.id), number: '05-3/12/07' }, admin);
      const patch = (token: string, body: unknown, id: number = made.id) => api('PATCH', `/expertise/cases/${id}/details`, body, token);

      // Пустое дело: данные по умолчанию, итог нулевой, править можно
      const empty = await ok('GET', `/expertise/cases/${made.id}`, undefined, admin);
      assert.equal(empty.canEdit, true);
      assert.equal(empty.details.hourlyRate, null);
      assert.deepEqual(empty.details.works, []);
      assert.equal(empty.totals.grandTotal, 0);

      // Проверка ввода: диапазоны, «цена не в сумах», нормо-час, неизвестная колонка сборника
      assert.equal((await patch(admin, { details: { seats: 100 } })).status, 400);
      assert.equal((await patch(admin, { details: { analogs: [{ mileage: 1000, price: 5000, source: '' }] } })).status, 400);
      assert.equal((await patch(admin, { details: { hourlyRate: 50 } })).status, 400);
      assert.equal((await patch(admin, { details: { normColumn: 'тачка' } })).status, 400);
      assert.equal((await patch(admin, { basics: { vin: 'BADVIN' } })).status, 400);

      // Работы по нормам: цену с часами считает сервер, присланная игнорируется; итоги — из общих формул
      const saved = await ok('PATCH', `/expertise/cases/${made.id}/details`, {
        details: {
          hourlyRate: 100_000,
          works: [
            { name: 'Капот — ремонт №2', kind: 'repair', hours: 2, qty: 1, normN: 658, price: 1 },
            { name: 'Ручная работа', kind: 'removal', hours: null, qty: 1, normN: null, price: 70_000 },
          ],
          paint: [{ name: 'Капот — окраска', paintHours: 1, polishHours: null, paintPrice: 3, polishPrice: 0 }],
          parts: [{ name: 'Фара левая', qty: 2, price: 1_000_000 }],
          materials: [{ name: 'Грунтовка', qty: 0.5, unit: 'кг', price: 100_000 }],
          damages: [{ part: 'Капот', damage: 'Вмятина', note: 'слева' }],
        },
      }, admin);
      assert.deepEqual(saved.details.works.map((w: { price: number }) => w.price), [200_000, 70_000]);
      assert.equal(saved.details.paint[0].paintPrice, 100_000);
      // Машине 4 года: надбавки нет; оценка не заполнена — износ запчастей 0
      assert.equal(saved.totals.repairTotal, 270_000);
      assert.equal(saved.totals.laborMarkupPct, 0);
      assert.equal(saved.totals.worksTotal, 370_000);
      assert.equal(saved.totals.sparePartsWithWear, 2_000_000);
      assert.equal(saved.totals.materialsTotal, 50_000);
      assert.equal(saved.totals.grandTotal, 370_000 + 2_000_000 + 50_000);

      // Частичное сохранение: список заменяется целиком, остальное остаётся; нормо-час меняется — суммы пересчитываются
      const again = await ok('PATCH', `/expertise/cases/${made.id}/details`, { details: { hourlyRate: 120_000 } }, admin);
      assert.deepEqual(again.details.works.map((w: { price: number }) => w.price), [240_000, 70_000]);
      assert.equal(again.details.parts.length, 1);
      assert.equal(again.details.damages[0].damage, 'Вмятина');
      const replaced = await ok('PATCH', `/expertise/cases/${made.id}/details`, { details: { parts: [] } }, admin);
      assert.deepEqual(replaced.details.parts, []);
      assert.equal(replaced.details.works.length, 2);

      // Оценка: снятая с производства — износ автомобиля и запчастей считается по общим формулам
      const val = await ok('PATCH', `/expertise/cases/${made.id}/details`, {
        basics: { carYear: 2016, mileage: 150_000 },
        details: { productionStatus: 'Снят с производства', productionStopYear: 2016, carClass: 'E', carLengthM: 4.86, isLocal: true, usageType: 'private', regionType: '200k_1m', economicWearPct: 0, parts: [{ name: 'Бампер', qty: 1, price: 1_000_000 }] },
      }, admin);
      assert.equal(val.case.carYear, 2016);
      assert.equal(val.case.mileage, 150_000);
      assert.equal(val.totals.valuation.wearMethod, 'combined');
      assert.ok(val.totals.valuation.vehicleWearPct > 50);
      assert.equal(val.totals.valuation.partsWearPct, 50, 'износ запчастей не больше 50% (п. 86)');
      assert.equal(val.totals.sparePartsWithWear, 500_000);
      assert.equal(val.totals.laborMarkupPct, 20, 'машине 10 лет — надбавка 20% к ремонту, не к окраске');

      // Права: эксперт правит своё дело (и основные поля), чужой эксперт и сотрудник без прав — нет, офис-поля эксперту недоступны
      assert.equal((await patch(exp1, { details: { carColor: 'Белый' }, basics: { mileage: 151_000 } })).status, 200);
      assert.equal((await ok('GET', `/expertise/cases/${made.id}`, undefined, exp1)).canEdit, true);
      assert.equal((await patch(exp2, { details: { carColor: 'Чёрный' } })).status, 404);
      assert.equal((await api('GET', `/expertise/cases/${made.id}`, undefined, exp2)).status, 404);
      assert.equal((await patch(exp1, { basics: { plate: 'X123' }, details: {} })).status, 200);
      assert.equal((await ok('GET', `/expertise/cases/${made.id}`, undefined, exp1)).case.fee, 0);
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'expertise.details' AND entity_id = $1`, [made.id])).rowCount);

      // Нормы времени: колонка по модели и классу (аналог), выбранная вручную, неизвестная модель без класса
      const norms = await ok('GET', '/expertise/norms?model=Chevrolet%20Cobalt&carClass=D', undefined, admin);
      assert.deepEqual([norms.column, norms.byAnalog, norms.manual], ['lacetti', true, false]);
      assert.ok(norms.items.length > 300 && norms.items.every((i: { hours: number; titleUz: string }) => i.hours > 0 && i.titleUz));
      const manual = await ok('GET', '/expertise/norms?model=Cobalt&carClass=D&column=epica', undefined, admin);
      assert.deepEqual([manual.column, manual.manual], ['epica', true]);
      assert.deepEqual((await ok('GET', '/expertise/norms?model=Unknown', undefined, admin)).items, []);
      assert.equal((await api('GET', '/expertise/norms?column=zzz', undefined, admin)).status, 400);

      // Закрытое дело — данные только для просмотра
      await pool.query(`UPDATE expertise_cases SET status = 'issued' WHERE id = $1`, [made.id]);
      assert.equal((await patch(admin, { details: { carColor: 'Красный' } })).data.code, 'CLOSED');
      const closed = await ok('GET', `/expertise/cases/${made.id}`, undefined, admin);
      assert.equal(closed.canEdit, false);
      assert.equal(closed.details.carColor, 'Белый');
    } finally {
      await setModules(mods);
    }
  });
  test('нумерация: следующий номер по шаблону, счёт по дням, строгий режим, настройка только у владельца', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    try {
      const mk = (extra: Record<string, unknown>) => api('POST', '/expertise/cases', { carModel: 'Nexia', plate: `N${made.length}${Math.floor(Math.random() * 1e6)}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', ...extra }, admin);
      const next = async (date: string, token = admin) => (await ok('GET', `/numbering/expertise_case/next?date=${date}`, undefined, token)).number;
      // Умолчание — как в заключениях AvtoExpert: «день-порядок/месяц/год», счёт заново каждый день
      assert.equal(await next('2026-09-30'), '30-1/09/07');
      for (const want of ['30-1/09/07', '30-2/09/07']) {
        const c = await ok('POST', '/expertise/cases', { carModel: 'Nexia', plate: `N${made.length}A${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30' }, admin);
        made.push(c.id);
        assert.equal(c.number, want);
      }
      assert.equal(await next('2026-09-30'), '30-3/09/07');
      assert.equal(await next('2026-10-01'), '01-1/10/07', 'новый день — счёт заново, день из двух цифр');
      // Номер, введённый руками, не по шаблону, в обычном режиме принимается и счёт не сбивает
      // Как в AvtoExpert Pro, по умолчанию строго: номер не по шаблону или с чужим днём — отказ; верный, введённый руками — принимается
      const wrong = await api('POST', '/expertise/cases', { carModel: 'Nexia', plate: `NM${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', number: 'Ручной-7' }, admin);
      assert.deepEqual([wrong.status, wrong.data.field], [400, 'number']);
      assert.match(wrong.data.error, /ДД-№\/ММ\/07/, 'в сообщении шаблон по-человечески');
      const wrongDay = await api('POST', '/expertise/cases', { carModel: 'Nexia', plate: `ND${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', number: '29-7/09/07' }, admin);
      assert.equal(wrongDay.status, 400, 'день в номере не совпадает с датой');
      const manual = await ok('POST', '/expertise/cases', { carModel: 'Nexia', plate: `NM${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', number: '30-7/09/07' }, admin);
      made.push(manual.id);
      const info = await ok('GET', '/numbering/expertise_case/info?date=2026-09-30', undefined, admin);
      assert.deepEqual([info.prefix, info.suffix, info.strict, info.taken], ['30-', '/09/07', true, [1, 2, 7]], 'части номера на дату, занятые порядковые');
      assert.equal(info.next, 8);
      const infoSelf = await ok('GET', `/numbering/expertise_case/info?date=2026-09-30&exclude=${manual.id}`, undefined, admin);
      assert.deepEqual(infoSelf.taken, [1, 2], 'собственный номер дела при правке не считается занятым');
      assert.equal((await ok('GET', '/numbering/expertise_case/info?date=2026-10-02', undefined, admin)).prefix, '02-', 'другая дата — другие день и месяц');
      assert.equal(await next('2026-09-30'), '30-8/09/07', 'свободный — после самого большого занятого, дыры не заполняются');
      // Номер строится по дате заключения, а не приёма: принято 30.09, заключение 02.10 → номер от 2 октября
      const late = await ok('POST', '/expertise/cases', { carModel: 'Nexia', plate: `NL${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', reportedOn: '2026-10-02' }, admin);
      made.push(late.id);
      assert.equal(late.number, '02-1/10/07');
      assert.equal(late.reportedOn, '2026-10-02');
      const early = await api('POST', '/expertise/cases', { carModel: 'Nexia', plate: `NE${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', reportedOn: '2026-09-29' }, admin);
      assert.deepEqual([early.status, early.data.field], [400, 'reportedOn']);
      assert.equal(await next('2026-09-30'), '30-8/09/07', 'номер от другой даты счёт 30 сентября не сдвигает');
      // Два дела одновременно получают разные номера (уникальный индекс + повтор)
      const twin = await Promise.all([1, 2].map((i) => mk({ plate: `T${i}${Date.now() % 100000}` })));
      assert.ok(twin.every((r) => r.status === 201));
      made.push(...twin.map((r) => r.data.id));
      assert.equal(new Set(twin.map((r) => r.data.number)).size, 2);

      // Права: следующий номер спрашивает офис; настройку меняют только владелец и администратор
      const opTok = operator;
      assert.equal((await api('GET', '/numbering/expertise_case/next', undefined, opTok)).status, 200);
      assert.equal((await api('PUT', '/numbering/expertise_case', { pattern: '{N}', reset: 'never', strict: false }, opTok)).status, 403);
      assert.equal((await api('GET', '/numbering/net_takogo/next', undefined, admin)).status, 404);
      const listed = await ok('GET', '/numbering', undefined, owner);
      assert.deepEqual(listed.map((x: { series: string; custom: boolean }) => [x.series, x.custom]), [['expertise_case', false]]);

      // Негодный шаблон отклоняется понятным текстом
      for (const pattern of ['', '{DD}/{MM}', '{N}{N}', '{DD}{N}', '{X}-{N}']) {
        const bad = await api('PUT', '/numbering/expertise_case', { pattern, reset: 'year', strict: false }, owner);
        assert.equal(bad.status, 400, pattern);
      }

      // Свой шаблон: «N/ГГГГ», счёт по году; строгий режим требует номер по шаблону
      const saved = await ok('PUT', '/numbering/expertise_case', { pattern: '{N}/{YYYY}', reset: 'year', strict: true }, owner);
      assert.equal(saved.custom, true);
      assert.match(saved.example, /^1\/\d{4}$/);
      assert.equal(await next('2026-12-05'), '1/2026');
      const strictBad = await api('POST', '/expertise/cases', { carModel: 'Nexia', plate: `NS${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-12-05', number: 'Э-9' }, admin);
      assert.equal(strictBad.status, 400);
      assert.equal(strictBad.data.field, 'number');
      const strictOk = await ok('POST', '/expertise/cases', { carModel: 'Nexia', plate: `NT${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-12-05' }, admin);
      made.push(strictOk.id);
      assert.equal(strictOk.number, '1/2026');
      assert.equal(await next('2026-12-05'), '2/2026');
      assert.equal(await next('2027-01-02'), '1/2027');
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'numbering.config'`)).rowCount);
    } finally {
      await pool.query(`DELETE FROM numbering_config WHERE series = 'expertise_case'`);
      if (made.length) await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      await setModules(mods);
    }
  });
  test('документы по шаблону: свой шаблон бизнеса, проверка загрузки, пробный документ, сборка с кэшем, «изменено после выдачи»', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const { registerDocumentKind, renderDocument, issueState } = await import('./core/documents/index.js');
    const { contentHash } = await import('./core/lib/content-hash.js');
    const { makeDocx, docxText } = await import('./core/documents/documents.testkit.js');
    const { withBusinessContext } = await import('./db/pool.js');
    const sample = { number: 'Т-1', owner: 'Иванов Иван', items: [{ idx: 1, name: 'Бампер' }] };
    const defaultTpl = makeDocx(['Стандартный № {number}']);
    registerDocumentKind({
      key: 'test_doc',
      label: 'Тестовый документ',
      module: 'expertise',
      fields: [{ key: 'number', label: 'Номер' }, { key: 'owner', label: 'Владелец' }, { key: 'items', label: 'Строки', rows: [{ key: 'idx', label: '№' }, { key: 'name', label: 'Название' }] }],
      sample,
      defaultTemplate: async () => defaultTpl,
    });
    const raw = (method: string, path: string, token: string, body?: Buffer, name = 'tpl.docx') =>
      fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, 'X-File-Name': encodeURIComponent(name), 'Content-Type': 'application/octet-stream' }, body: body as never });
    try {
      // Видят и меняют только владелец и администратор
      assert.equal((await api('GET', '/documents', undefined, operator)).status, 403);
      const kinds = await ok('GET', '/documents', undefined, owner);
      const k = kinds.find((x: { kind: string }) => x.kind === 'test_doc');
      assert.deepEqual([k.source, k.version, k.fields.length], ['default', 0, 3]);
      assert.equal((await api('GET', '/documents/net_takogo/sample', undefined, owner)).status, 404);

      // Пока шаблон стандартный: пробный документ собирается по образцу
      const s0 = Buffer.from(await (await raw('GET', '/documents/test_doc/sample', owner)).arrayBuffer());
      assert.equal(docxText(s0), 'Стандартный № Т-1');

      // Загрузка: не Word, макросы, неизвестная метка, неисправная разметка — отказ с причиной; шаблон не меняется
      const bad = async (buf: Buffer) => (await raw('PUT', '/documents/test_doc/template', owner, buf)).json() as Promise<{ error: string; code: string }>;
      assert.equal((await bad(Buffer.from('просто текст'.repeat(20)))).code, 'TEMPLATE_INVALID');
      assert.match((await bad(makeDocx(['x'], { 'word/vbaProject.bin': 'm' }))).error, /макросы/);
      const typo = await bad(makeDocx(['Номер {nomer}, владелец {owner}']));
      assert.equal(typo.code, 'TEMPLATE_UNKNOWN_FIELDS');
      assert.match(typo.error, /\{nomer\}/);
      assert.equal((await bad(makeDocx(['{#items}{name}']))).code, 'TEMPLATE_INVALID');
      assert.equal((await raw('PUT', '/documents/test_doc/template', operator, makeDocx(['{number}']))).status, 403);
      assert.equal((await ok('GET', '/documents', undefined, owner)).find((x: { kind: string }) => x.kind === 'test_doc').source, 'default');

      // Свой шаблон: загрузился, версия 1, пробный документ уже по нему
      const own = makeDocx(['Заключение № {number} — {owner}', '{#items}', '{idx}) {name}', '{/items}']);
      const up = await (await raw('PUT', '/documents/test_doc/template', owner, own, 'Мой бланк.docx')).json() as { source: string; name: string; version: number; uploadedBy: string };
      assert.deepEqual([up.source, up.name, up.version, up.uploadedBy], ['custom', 'Мой бланк.docx', 1, 'Владелец']);
      assert.equal(docxText(Buffer.from(await (await raw('GET', '/documents/test_doc/sample', owner)).arrayBuffer())), 'Заключение № Т-1 — Иванов Иван\n1) Бампер');
      assert.equal(Buffer.compare(Buffer.from(await (await raw('GET', '/documents/test_doc/template', owner)).arrayBuffer()), own), 0, 'скачивается тот же файл');

      // Сборка по данным дела: из памяти, пока данные те же; выдача запоминается, правка после выдачи видна
      const me = await ok('GET', '/auth/me', undefined, owner);
      const user = { ...me, id: me.id, businessId: me.businessId ?? 1, modules: me.modules } as never;
      const data = { number: '5-1/12/26', owner: 'Сидоров', items: [{ idx: 1, name: 'Капот' }, { idx: 2, name: 'Дверь' }] };
      const hash1 = contentHash(data);
      const run = (d: typeof data, h: string, markIssued: boolean) => withBusinessContext(1, () => renderDocument({ kind: 'test_doc', refId: 777, hash: h, data: d, markIssued }, user));
      const r1 = await run(data, hash1, false);
      assert.equal(docxText(r1.buffer), 'Заключение № 5-1/12/26 — Сидоров\n1) Капот\n2) Дверь');
      assert.equal((await run(data, hash1, false)).cached, true);
      assert.deepEqual(await withBusinessContext(1, () => issueState(pool as never, 'test_doc', 777, hash1)), { issued: false, issuedAt: null, issuedBy: null, editedAfterIssue: false });
      await run(data, hash1, true);
      const st1 = await withBusinessContext(1, () => issueState(appPool, 'test_doc', 777, hash1));
      assert.deepEqual([st1.issued, st1.editedAfterIssue, st1.issuedBy], [true, false, 'Владелец']);
      const data2 = { ...data, owner: 'Сидоров С.' };
      assert.equal((await withBusinessContext(1, () => issueState(appPool, 'test_doc', 777, contentHash(data2)))).editedAfterIssue, true, 'после выдачи данные изменились');
      assert.equal((await withBusinessContext(1, () => issueState(appPool, 'test_doc', 778, hash1))).issued, false, 'у другого дела выдачи нет');
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'document.issue' AND entity_id = 777`)).rowCount);

      // Новый шаблон сбрасывает готовые документы; возврат стандартного — тоже
      await raw('PUT', '/documents/test_doc/template', owner, makeDocx(['Новый бланк {number}']));
      assert.equal(docxText((await run(data, hash1, false)).buffer), 'Новый бланк 5-1/12/26');
      const back = await (await raw('DELETE', '/documents/test_doc/template', owner)).json() as { source: string };
      assert.equal(back.source, 'default');
      assert.equal(docxText((await run(data, hash1, false)).buffer), 'Стандартный № 5-1/12/26');
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'document.template_reset'`)).rowCount);
      // Журнал выдач не стирается вместе с шаблоном
      assert.equal((await pool.query(`SELECT count(*)::int AS n FROM document_issues WHERE kind = 'test_doc'`)).rows[0].n, 1);
    } finally {
      await pool.query(`DELETE FROM document_templates WHERE kind = 'test_doc'`);
      await setModules(mods);
    }
  });
  test('проверки при сохранении дела: ФИО, техпаспорт, номер двигателя, год, дата приёма — как в AvtoExpert Pro', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    try {
      const body = { carModel: 'Chevrolet Nexia', plate: `V${Date.now() % 1000000}`, fee: 0, customerName: 'Клиент Проверка', phone: '+998 90 800 00 04', receivedOn: '2026-12-05' };
      const bad = async (extra: Record<string, unknown>, field: string) => {
        const r = await api('POST', '/expertise/cases', { ...body, plate: `V${Math.floor(Math.random() * 1e8)}`, ...extra }, admin);
        assert.equal(r.status, 400, field);
        assert.equal(r.data.field, field);
      };
      // Госномер: русские буквы-двойники → латиница, формат по виду номера «30/A407KB», мусор и длинное — отказ
      const plateOf = async (plate: string) => {
        const r = await api('POST', '/expertise/cases', { ...body, plate }, admin);
        if (r.status === 201) made.push(r.data.id);
        return r;
      };
      assert.equal((await plateOf('30 а407кв')).data.plate, '30/A407KB', 'кириллические А, К, В заменены на латиницу');
      assert.equal((await plateOf('01-123-abc')).data.plate, '01/123ABC');
      assert.equal((await plateOf('01h123456')).data.plate, '01/H123456');
      await bad({ plate: 'ЭТО-СЛИШКОМ-ДЛИННЫЙ-НОМЕР-123456' }, 'plate');
      await bad({ plate: '!!!' }, 'plate');
      assert.equal((await ok('GET', '/expertise/cases?q=30a407', undefined, admin)).cases.length >= 1, true, 'ищут без «/» и в любом регистре');
      await bad({ vin: 'KL1SF69YD7B1234567890' }, 'vin');
      assert.equal((await api('POST', '/expertise/cases', { ...body, plate: `V${Math.floor(Math.random() * 1e8)}`, vin: 'кl1sf69yd7b123456' }, admin)).data.vin, 'KL1SF69YD7B123456', 'VIN: русские К и другие двойники заменены');
      await bad({ ownerName: 'Иванов' }, 'ownerName');
      await bad({ ownerName: 'Иванов 123 <b>' }, 'ownerName');
      await bad({ carYear: new Date().getFullYear() + 2 }, 'carYear');
      await bad({ receivedOn: '2999-01-01' }, 'receivedOn');
      const c = await ok('POST', '/expertise/cases', { ...body, carModel: 'Chevrolet Cobalt', ownerName: 'Иванов Иван', carYear: new Date().getFullYear() + 1 }, admin);
      made.push(c.id);
      // Новое дело получает значения по умолчанию, как в AvtoExpert Pro: по модели из списка — класс, длина, сборка
      const fresh = (await ok('GET', `/expertise/cases/${c.id}`, undefined, admin)).details;
      assert.deepEqual(
        [fresh.odometerStatus, fresh.passportMatch, fresh.productionStatus, fresh.bargainPct, fresh.carClass, fresh.carLengthM, fresh.isLocal, fresh.usageType],
        ['Исправен', true, 'В производстве', 95, 'D', 4.48, true, 'private'],
      );
      const patch = (details: object, basics: object = {}) => api('PATCH', `/expertise/cases/${c.id}/details`, { details, basics }, admin);
      const badPass = await patch({ techPassport: 'FFFFY66554' });
      assert.deepEqual([badPass.status, badPass.data.field], [400, 'techPassport'], 'в field — само поле: экран откладывает только его');
      assert.equal((await patch({}, { carYear: 20 })).data.field, 'carYear');
      assert.equal((await patch({ engineNumber: '!!' })).status, 400);
      assert.equal((await patch({}, { ownerName: 'Один' })).status, 400);
      const good = await patch({ techPassport: 'aaf 0123456', engineNumber: 'f16d3 1234567', cameraModel: 'Canon EOS 250D' });
      assert.equal(good.status, 200);
      assert.deepEqual([good.data.details.techPassport, good.data.details.engineNumber, good.data.details.cameraModel], ['AAF 0123456', 'F16D3 1234567', 'Canon EOS 250D']);
      assert.equal((await patch({ techPassport: '' , engineNumber: '' })).status, 200, 'пустое — черновик, можно');
    } finally {
      if (made.length) await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      await setModules(mods);
    }
  });
  test('одновременная правка дела: чужое не затирается, разные поля не мешают, «оставить моё» и «взять чужое» работают', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    try {
      const c = await ok('POST', '/expertise/cases', { carModel: 'Chevrolet Nexia', plate: `K${Date.now() % 1000000}`, fee: 0, customerName: 'Клиент Конфликт', phone: '+998 90 800 00 05', receivedOn: '2026-12-05' }, admin);
      made.push(c.id);
      const patch = (token: string, body: object) => api('PATCH', `/expertise/cases/${c.id}/details`, body, token);
      // Двое открыли дело: оба видят цвет пустым и работы без строк
      const seen = await ok('GET', `/expertise/cases/${c.id}`, undefined, admin);
      const base = { details: { carColor: seen.details.carColor, works: seen.details.works }, basics: { mileage: seen.case.mileage } };
      // Первый сохранил цвет
      assert.equal((await patch(admin, { details: { carColor: 'Белый' }, base: { details: { carColor: '' } } })).status, 200);
      // Второй правит ТОТ ЖЕ цвет, считая его пустым: отказ с названием поля, чужое не затёрто
      const clash = await patch(operator, { details: { carColor: 'Чёрный' }, base: { details: { carColor: base.details.carColor } } });
      assert.equal(clash.status, 409);
      assert.equal(clash.data.code, 'EDIT_CONFLICT');
      assert.equal(clash.data.field, 'carColor');
      assert.match(clash.data.error, /Админ/);
      assert.equal((await ok('GET', `/expertise/cases/${c.id}`, undefined, admin)).details.carColor, 'Белый');
      // Другое поле тем же человеком не мешает
      const row = { name: 'Капот — ремонт', kind: 'repair', hours: 2, qty: 1, normN: null, price: 0 };
      assert.equal((await patch(operator, { details: { works: [row] }, base: { details: { works: base.details.works } } })).status, 200);
      // Пробег (основные данные): первый поменял, второй с устаревшим «был» — конфликт; без base — как раньше, перезапись
      assert.equal((await patch(admin, { basics: { mileage: 100000 }, base: { basics: { mileage: null } } })).status, 200);
      const m = await patch(operator, { basics: { mileage: 120000 }, base: { basics: { mileage: null } } });
      assert.deepEqual([m.status, m.data.field], [409, 'mileage']);
      // «Оставить моё»: второй перечитал, увидел 100000 и отправляет с новым base
      assert.equal((await patch(operator, { basics: { mileage: 120000 }, base: { basics: { mileage: 100000 } } })).status, 200);
      // Работы: значение с пересчитанной суммой совпадает с тем, что отдаёт сервер, — лишних конфликтов нет
      const now = await ok('GET', `/expertise/cases/${c.id}`, undefined, admin);
      assert.equal((await patch(admin, { details: { works: [...now.details.works, { ...row, name: 'Дверь — ремонт' }] }, base: { details: { works: now.details.works } } })).status, 200);
      // Без base — прежнее поведение (перезапись)
      assert.equal((await patch(operator, { details: { carColor: 'Серый' } })).status, 200);
      assert.equal((await ok('GET', `/expertise/cases/${c.id}`, undefined, admin)).details.carColor, 'Серый');
    } finally {
      if (made.length) await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      await setModules(mods);
    }
  });
  test('подсказки запчастей: частые сверху, цена по той же модели в первую очередь, нули и пустые названия не попадают', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    try {
      const mk = async (model: string, parts: object[]) => {
        const c = await ok('POST', '/expertise/cases', { carModel: model, plate: `P${Math.floor(Math.random() * 1e8)}`, fee: 0, customerName: 'Клиент Запчасти', phone: '+998 90 800 00 06', receivedOn: '2026-12-05' }, admin);
        made.push(c.id);
        await ok('PATCH', `/expertise/cases/${c.id}/details`, { details: { parts } }, admin);
      };
      await mk('Chevrolet Nexia', [{ name: 'Бампер передний', qty: 1, price: 1_800_000 }]);
      await mk('Chevrolet Lacetti', [{ name: 'бампер передний ', qty: 1, price: 2_000_000 }, { name: 'Фара левая', qty: 1, price: 500_000 }, { name: 'Бесплатная деталь', qty: 1, price: 0 }]);
      const nexia = await ok('GET', '/expertise/part-suggestions?model=chevrolet%20nexia', undefined, admin);
      const bumper = nexia.find((x: { name: string }) => x.name.toLowerCase().startsWith('бампер'));
      assert.deepEqual([bumper.price, bumper.uses], [1_800_000, 2], 'по Nexia — её цена; названия с разным регистром и пробелами — одна запчасть');
      assert.equal(nexia[0].uses >= nexia[1].uses, true, 'частые сверху');
      const lacetti = await ok('GET', '/expertise/part-suggestions?model=Chevrolet%20Lacetti', undefined, admin);
      assert.equal(lacetti.find((x: { name: string }) => x.name.toLowerCase().startsWith('бампер')).price, 2_000_000);
      assert.equal(lacetti.some((x: { name: string }) => x.name === 'Бесплатная деталь'), false, 'нулевая цена — не подсказка');
      const other = await ok('GET', '/expertise/part-suggestions?model=Toyota', undefined, admin);
      assert.ok(other.find((x: { name: string }) => x.name.toLowerCase().startsWith('бампер')).price > 0, 'другая модель — последняя цена по любой');
    } finally {
      if (made.length) await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      await setModules(mods);
    }
  });
  test('эксперты только по имени: список, добавление и правка, дело с таким экспертом, имя в документе, удаление и отключение', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    let expertId = 0;
    try {
      const { docxText } = await import('./core/documents/documents.testkit.js');
      // Добавляет и правит только офис; имя уникально; пустое — отказ
      assert.equal((await api('POST', '/expertise/experts', { name: 'Без прав' }, operator)).status === 201, true, 'кассир-оператор ведёт дела по умолчанию');
      const created = await ok('POST', '/expertise/experts', { name: 'Рахимов Бахтиёр' }, admin);
      expertId = created.id;
      assert.deepEqual([created.name, created.userLinked, created.active, created.cases], ['Рахимов Бахтиёр', false, true, 0]);
      assert.equal((await api('POST', '/expertise/experts', { name: 'рахимов бахтиёр' }, admin)).data.code, 'DUPLICATE');
      assert.equal((await api('POST', '/expertise/experts', { name: '  ' }, admin)).status, 400);
      assert.ok((await ok('GET', '/expertise/experts', undefined, admin)).some((e: { id: number }) => e.id === expertId));
      assert.equal((await api('GET', '/expertise/experts', undefined, owner)).status, 200);

      // Дело с экспертом «по имени»: имя в карточке и в документе; видят дело офис, а входа у эксперта нет
      const c = await ok('POST', '/expertise/cases', { carModel: 'Chevrolet Nexia', carYear: 2012, plate: `E${Date.now() % 1000000}`, vin: 'KL1SF69YD7B123456', mileage: 100000, fee: 0, customerName: 'Клиент Эксперт', phone: '+998 90 800 00 07', receivedOn: '2026-12-05', expertId }, admin);
      made.push(c.id);
      assert.deepEqual([c.expertId, c.expertName, c.expertUserId], [expertId, 'Рахимов Бахтиёр', null]);
      assert.equal((await ok('GET', '/expertise/experts?all=1', undefined, admin)).find((e: { id: number }) => e.id === expertId).cases, 1);
      const details = { carColor: 'Белый', bodyType: 'Седан', techPassport: 'AAF 0123456', techPassportPlace: 'ГАИ', odometerStatus: 'Исправен', transmissionType: 'МКПП', productionStatus: 'В производстве', analogs: [1, 2, 3].map((i) => ({ mileage: 100_000 + i, price: 80_000_000 + i, source: '' })), factoryPrice: 150_000_000, bargainPct: 95, carClass: 'D', hourlyRate: 120_000, damages: [{ part: 'Бампер', damage: 'Трещина' }], works: [{ name: 'Ремонт', kind: 'repair', hours: 1, qty: 1, normN: null, price: 0 }] };
      await pool.query(`UPDATE expertise_cases SET details = $2::jsonb, owner_name = 'Иванов Иван' WHERE id = $1`, [c.id, JSON.stringify(details)]);
      await pool.query(`INSERT INTO files (business_id, ref_type, ref_id, name, mime, size, sha256, storage_key) SELECT business_id, 'expertise_case', id, 'f.jpg', 'image/jpeg', 1000, repeat('c', 64), 'test/none' FROM expertise_cases WHERE id = $1`, [c.id]);
      assert.deepEqual((await ok('GET', `/expertise/cases/${c.id}`, undefined, admin)).missing, [], 'эксперт по имени — это назначенный эксперт для «заполнено»');
      const word = async () => docxText(Buffer.from(await (await fetch(`${base}/expertise/cases/${c.id}/conclusion?check=1`, { headers: { Authorization: `Bearer ${admin}` } })).arrayBuffer()));
      assert.match(await word(), /Рахимов Бахтиёр/);

      // Переименование: имя в заключении меняется, дело считается изменённым; удалить эксперта с делами нельзя — только отключить
      const renamed = await ok('PUT', `/expertise/experts/${expertId}`, { name: 'Рахимов Б.', active: true }, admin);
      assert.equal(renamed.name, 'Рахимов Б.');
      assert.match(await word(), /Рахимов Б\./);
      assert.equal((await api('DELETE', `/expertise/experts/${expertId}`, undefined, admin)).data.code, 'HAS_CASES');
      assert.equal((await ok('PUT', `/expertise/experts/${expertId}`, { name: 'Рахимов Б.', active: false }, admin)).active, false);
      assert.equal((await ok('GET', '/expertise/experts', undefined, admin)).some((e: { id: number }) => e.id === expertId), false, 'отключённый в выборе не показывается');
      assert.equal((await api('POST', '/expertise/cases', { carModel: 'Nexia', plate: `E2${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Эксперт', phone: '+998 90 800 00 07', receivedOn: '2026-12-05', expertId }, admin)).data.field, 'expertId', 'на отключённого дело не назначить');
      assert.equal((await ok('GET', '/expertise/experts?all=1', undefined, admin)).some((e: { id: number }) => e.id === expertId), true, 'в окне управления виден');

      // Эксперт без дел удаляется; сотрудника с ролью «Эксперт» из списка не удалить
      const spare = await ok('POST', '/expertise/experts', { name: 'Временный Эксперт' }, admin);
      assert.deepEqual(await ok('DELETE', `/expertise/experts/${spare.id}`, undefined, admin), { ok: true });
      const staff = await ok('POST', '/users', { username: 'nm1', password: 'name-pass-1', fullName: 'Эксперт Сотрудник', role: 'master' }, admin);
      const linked = (await ok('GET', '/expertise/experts', undefined, admin)).find((e: { name: string }) => e.name === 'Эксперт Сотрудник');
      assert.equal(linked.userLinked, true, 'сотрудник с ролью «Эксперт» попал в список сам');
      assert.equal((await api('DELETE', `/expertise/experts/${linked.id}`, undefined, admin)).data.code, 'LINKED_USER');
      assert.ok(staff.id);
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'expertise.expert_add'`)).rowCount);
    } finally {
      if (made.length) {
        await pool.query(`DELETE FROM files WHERE ref_type = 'expertise_case' AND ref_id = ANY($1::int[])`, [made]);
        await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      }
      await setModules(mods);
    }
  });
  test('заключение в Word: только по заполненному делу, выдача запоминается, правка после выдачи видна, права', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    try {
      const { docxText } = await import('./core/documents/documents.testkit.js');
      const loginAs = async (u: string, pw: string) => (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: pw }) })).json()).token;
      const exA = await ok('POST', '/users', { username: 'concl1', password: 'expert-pass-1', fullName: 'Эксперт Заключений', role: 'master' }, admin);
      await ok('POST', '/users', { username: 'concl2', password: 'expert-pass-2', fullName: 'Эксперт Чужой', role: 'master' }, admin);
      const tokA = await loginAs('concl1', 'expert-pass-1');
      const tokB = await loginAs('concl2', 'expert-pass-2');
      const c = await ok('POST', '/expertise/cases', { carModel: 'Chevrolet Nexia', carYear: 2012, plate: `Z${Date.now() % 1000000}`, vin: 'KL1SF69YD7B123456', mileage: 142000, fee: 0, customerName: 'Клиент Word', phone: '+998 90 800 00 03', receivedOn: '2026-12-05', expertId: await expertProfile(exA.id) }, admin);
      made.push(c.id);
      const get = (token: string, q = '') => fetch(`${base}/expertise/cases/${c.id}/conclusion${q}`, { headers: { Authorization: `Bearer ${token}` } });
      // Пустое дело: 409 и список, чего не хватает
      const empty = await get(admin);
      assert.equal(empty.status, 409);
      const body = (await empty.json()) as { code: string; error: string };
      assert.equal(body.code, 'NOT_COMPLETE');
      assert.match(body.error, /заполнено не полностью/);
      assert.equal((await ok('GET', `/expertise/cases/${c.id}`, undefined, admin)).conclusion.ready, false);
      const listed = async () => (await ok('GET', '/expertise/cases', undefined, admin)).cases.find((x: { id: number }) => x.id === c.id);
      assert.ok((await listed()).missingCount > 0, 'в списке видно, сколько пунктов не заполнено');

      // Заполнили: файл Word, номер и данные в тексте, выдача записана
      const details = { carColor: 'Белый', bodyType: 'Седан', techPassport: 'AAF 0123456', techPassportPlace: 'ГАИ Ташкент', odometerStatus: 'Исправен', transmissionType: 'МКПП', productionStatus: 'В производстве', analogs: [1, 2, 3].map((i) => ({ mileage: 100_000 + i, price: 80_000_000 + i, source: 'olx.uz' })), factoryPrice: 150_000_000, bargainPct: 95, carClass: 'B', hourlyRate: 120_000, damages: [{ part: 'Бампер', damage: 'Трещина' }], works: [{ name: 'Ремонт бампера', kind: 'repair', hours: 1, qty: 1, normN: null, price: 120_000 }] };
      await pool.query(`UPDATE expertise_cases SET details = $2::jsonb, owner_name = 'Иванов Иван' WHERE id = $1`, [c.id, JSON.stringify(details)]);
      await pool.query(`INSERT INTO files (business_id, ref_type, ref_id, name, mime, size, sha256, storage_key) SELECT business_id, 'expertise_case', id, 'f.jpg', 'image/jpeg', 1000, repeat('b', 64), 'test/none' FROM expertise_cases WHERE id = $1`, [c.id]);
      const st0 = (await ok('GET', `/expertise/cases/${c.id}`, undefined, admin)).conclusion;
      assert.deepEqual([st0.ready, st0.issued, st0.editedAfterIssue], [true, false, false]);
      assert.equal((await listed()).missingCount, 0, 'всё заполнено — в списке «заполнено»');

      // Проверка (check=1) не считается выдачей; фото на складе нет — документ собирается без него, а не падает
      const chk = await get(admin, '?check=1');
      assert.equal(chk.status, 200);
      assert.match(chk.headers.get('content-type') ?? '', /wordprocessingml/);
      assert.match(decodeURIComponent(chk.headers.get('content-disposition') ?? ''), /Заключение_.*\.docx/);
      assert.equal((await ok('GET', `/expertise/cases/${c.id}`, undefined, admin)).conclusion.issued, false);
      const text = docxText(Buffer.from(await chk.arrayBuffer()));
      assert.match(text, new RegExp(c.number.replace(/[/-]/g, '.')));
      assert.match(text, /Chevrolet Nexia/);
      assert.match(text, /Иванов Иван/);
      assert.match(text, /Эксперт Заключений/);

      // Скачивание экспертом — выдача: запомнилось; данные те же — «изменено» нет; потом правка — «изменено после скачивания»
      const inList = async () => (await ok('GET', '/expertise/cases', undefined, admin)).cases.find((x: { id: number }) => x.id === c.id);
      assert.deepEqual([(await inList()).conclusionIssued, (await inList()).editedAfterIssue], [undefined, undefined], 'до выдачи в списке значков нет');
      assert.equal((await get(tokA)).status, 200);
      assert.deepEqual([(await inList()).conclusionIssued, (await inList()).editedAfterIssue], [true, false], 'выдано, правок после выдачи нет');
      const st1 = (await ok('GET', `/expertise/cases/${c.id}`, undefined, admin)).conclusion;
      assert.deepEqual([st1.issued, st1.editedAfterIssue, st1.issuedBy], [true, false, 'Эксперт Заключений']);
      await ok('PATCH', `/expertise/cases/${c.id}/details`, { details: { carColor: 'Чёрный' } }, tokA);
      assert.equal((await inList()).editedAfterIssue, true, 'правка после выдачи — значок в списке дел');
      const st2 = (await ok('GET', `/expertise/cases/${c.id}`, undefined, admin)).conclusion;
      assert.deepEqual([st2.issued, st2.editedAfterIssue], [true, true]);
      assert.match(docxText(Buffer.from(await (await get(admin, '?check=1')).arrayBuffer())), /Чёрный/, 'после правки документ собран заново');
      await ok('PATCH', `/expertise/cases/${c.id}/details`, { details: { carColor: 'Белый' } }, tokA);
      assert.equal((await inList()).editedAfterIssue, false, 'вернули как было — отпечаток тот же, значка нет');
      await ok('PATCH', `/expertise/cases/${c.id}/details`, { details: { carColor: 'Чёрный' } }, tokA);

      // Права: чужому эксперту дело не видно, кассиру без прав на дела — отказ; сломанное заполнение возвращает 409
      assert.equal((await get(tokB)).status, 404);
      assert.equal((await get(operator)).status, 200, 'кассир-оператор ведёт дела по умолчанию');
      await pool.query(`UPDATE expertise_cases SET vin = '' WHERE id = $1`, [c.id]);
      assert.equal((await get(admin)).status, 409);
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'document.issue' AND entity_id = $1`, [c.id])).rowCount);
    } finally {
      if (made.length) {
        await pool.query(`DELETE FROM files WHERE ref_type = 'expertise_case' AND ref_id = ANY($1::int[])`, [made]);
        await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      }
      await setModules(mods);
    }
  });
  test('вложения: фото и PDF к делу — тип по содержимому, дубли, порядок, права эксперта, чужой бизнес, закрытое дело', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    try {
      const { randomBytes } = await import('node:crypto');
      const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(400)]);
      const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(400)]);
      const pdf = () => Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(400)]);
      const raw = async (method: string, path: string, body: Buffer | undefined, token: string, headers: Record<string, string> = {}) => {
        const res = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, ...headers }, body: body ? new Uint8Array(body) : undefined });
        const buf = Buffer.from(await res.arrayBuffer());
        let data: any = {};
        try {
          data = JSON.parse(buf.toString('utf8'));
        } catch {
          /* файл */
        }
        return { status: res.status, data, buf, headers: res.headers };
      };
      const loginAs = async (u: string, pw: string) =>
        (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: pw }) })).json()).token;
      const ex1 = await ok('POST', '/users', { username: 'fil1', password: 'files-pass-1', fullName: 'Эксперт Фото', role: 'master' }, admin);
      const ex2 = await ok('POST', '/users', { username: 'fil2', password: 'files-pass-2', fullName: 'Эксперт Чужой', role: 'master' }, admin);
      const exp1 = await loginAs('fil1', 'files-pass-1');
      const exp2 = await loginAs('fil2', 'files-pass-2');
      const made = await ok('POST', '/expertise/cases', { carModel: 'Chevrolet Cobalt', plate: '01F001AA', fee: 0, receivedOn: '2026-12-05', expertId: await expertProfile(ex1.id), number: '05-4/12/07' }, admin);
      const up = (token: string, bytes: Buffer, q = '', refId: number = made.id, refType = 'expertise_case') =>
        raw('POST', `/files?refType=${refType}&refId=${refId}${q}`, bytes, token, { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent('Передний бампер.jpg') });

      assert.equal((await ok('GET', '/files/status', undefined, admin)).enabled, true);
      // Страница вправе показывать картинки из загруженного файла (blob:) — иначе открытые фото были бы пустыми
      assert.match((await fetch(base + '/files/status', { headers: { Authorization: `Bearer ${admin}` } })).headers.get('content-security-policy') ?? '', /img-src 'self' data: blob:/);
      // Вид без владельца, чужое содержимое под видом фото, пустой файл
      assert.equal((await up(admin, jpeg(), '', made.id, 'nothing')).data.field, 'refType');
      assert.equal((await up(admin, Buffer.from('<script>alert(1)</script>'.padEnd(300, ' ')))).data.code, 'FILE_TYPE');
      assert.equal((await up(admin, Buffer.alloc(10, 1))).status, 400);
      assert.equal((await up(admin, Buffer.alloc(8 * 1024 * 1024 + 2000, 1))).status, 413);

      // Загрузка: название по-русски, подпись, тип по содержимому; дубль — нельзя
      const first = jpeg();
      const f1 = (await up(admin, first, '&caption=' + encodeURIComponent('Перед слева'))).data;
      assert.equal(f1.name, 'Передний бампер.jpg');
      assert.equal(f1.caption, 'Перед слева');
      assert.equal(f1.mime, 'image/jpeg');
      assert.equal((await up(admin, first)).data.code, 'DUPLICATE_FILE');
      const f2 = (await up(admin, png())).data;
      const f3 = (await up(admin, pdf())).data;
      assert.deepEqual([f2.mime, f3.mime, f3.kind], ['image/png', 'application/pdf', 'pdf']);
      assert.deepEqual((await ok('GET', `/files?refType=expertise_case&refId=${made.id}`, undefined, admin)).map((x: { id: number }) => x.id), [f1.id, f2.id, f3.id]);

      // Выдача: байты те же, тип из содержимого, браузеру запрещено угадывать и исполнять
      const got = await raw('GET', `/files/${f1.id}`, undefined, admin);
      assert.equal(got.status, 200);
      assert.ok(got.buf.equals(first));
      assert.equal(got.headers.get('content-type'), 'image/jpeg');
      assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
      assert.match(got.headers.get('content-security-policy') ?? '', /sandbox/);

      // Подпись, порядок (список обязан быть полным), удаление — файл больше не отдаётся
      assert.equal((await ok('PATCH', `/files/${f2.id}`, { caption: 'Задний бампер' }, admin)).caption, 'Задний бампер');
      const re = await ok('POST', '/files/reorder', { refType: 'expertise_case', refId: made.id, ids: [f3.id, f1.id, f2.id] }, admin);
      assert.deepEqual(re.map((x: { id: number }) => x.id), [f3.id, f1.id, f2.id]);
      assert.equal((await api('POST', '/files/reorder', { refType: 'expertise_case', refId: made.id, ids: [f3.id, f1.id] }, admin)).data.code, 'FILES_CHANGED');
      await ok('DELETE', `/files/${f3.id}`, undefined, admin);
      assert.equal((await raw('GET', `/files/${f3.id}`, undefined, admin)).status, 404);
      assert.equal((await ok('GET', `/files?refType=expertise_case&refId=${made.id}`, undefined, admin)).length, 2);
      // Тот же файл после удаления можно приложить снова
      assert.equal((await up(admin, Buffer.from(first))).data.code, 'DUPLICATE_FILE', 'f1 ещё не удалён');
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'file.delete' AND entity_id = $1`, [f3.id])).rowCount);

      // Эксперт: свои дела — смотрит и прикладывает; чужой эксперт и кассир без прав — «не найдено»
      assert.equal((await up(exp1, jpeg())).status, 201);
      assert.equal((await raw('GET', `/files/${f1.id}`, undefined, exp1)).status, 200);
      assert.equal((await up(exp2, jpeg())).status, 404);
      assert.equal((await raw('GET', `/files?refType=expertise_case&refId=${made.id}`, undefined, exp2)).status, 404);
      assert.equal((await raw('GET', `/files/${f1.id}`, undefined, exp2)).status, 404);
      assert.equal((await api('PATCH', `/files/${f1.id}`, { caption: 'чужой' }, exp2)).status, 404);
      assert.equal((await api('DELETE', `/files/${f1.id}`, undefined, exp2)).status, 404);
      assert.equal((await raw('GET', `/files/${f1.id}`, undefined, owner)).status, 200, 'владелец — офис, файлы видит');
      await ok('POST', '/users', { username: 'filw', password: 'files-pass-3', fullName: 'Официант', role: 'waiter' }, admin);
      const waiter = await loginAs('filw', 'files-pass-3');
      assert.equal((await raw('GET', `/files/${f1.id}`, undefined, waiter)).status, 404, 'сотрудник без прав на дела — не найдено');
      assert.equal((await up(waiter, jpeg())).status, 404);
      assert.ok(ex2.id);

      // Чужой бизнес не видит строки: приложение без своего бизнеса в контексте не читает ни одной
      assert.ok((await pool.query(`SELECT count(*)::int AS n FROM files`)).rows[0].n >= 3);
      assert.equal((await appPool.query(`SELECT count(*)::int AS n FROM files`)).rows[0].n, 0);

      // Закрытое дело (выдано) — файлы менять нельзя, смотреть можно
      await pool.query(`UPDATE expertise_cases SET status = 'issued' WHERE id = $1`, [made.id]);
      assert.equal((await up(admin, jpeg())).data.code, 'CLOSED');
      assert.equal((await api('DELETE', `/files/${f1.id}`, undefined, admin)).data.code, 'CLOSED');
      assert.equal((await raw('GET', `/files/${f1.id}`, undefined, admin)).status, 200);

      // Модуль выключен — вложения закрыты
      await setModules(mods);
      assert.equal((await raw('GET', `/files/${f1.id}`, undefined, admin)).status, 403);
    } finally {
      await setModules(mods);
    }
  });
  test('баллы доверия: по умолчанию выключены, порог закрывает долг, баллы по истории и вручную, веса, неизменяемый журнал', async () => {
    await ok('POST', '/users', { username: 'opt', password: 'opt-password', fullName: 'Кассир Т', role: 'operator', permissions: ['session.start', 'bar.sell', 'debts.manage'] }, owner);
    const opt = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'opt', password: 'opt-password' }) })).json()).token;
    const tz = process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent';
    const settings = await ok('GET', '/trust/settings', undefined, owner);
    assert.equal(settings.on, false);
    assert.ok(settings.rules.some((r: { key: string }) => r.key === 'debt_on_time'));
    const save = (patch: object) => api('PUT', '/trust/settings', { ...Object.fromEntries(['on', 'debtMin', 'levels', 'presets', 'weights', 'longSessionMin', 'offpeakFrom', 'offpeakTo'].map((k) => [k, settings[k]])), ...patch }, owner);
    try {
      // Выключено — долг пишется как раньше
      const c1 = await ok('POST', '/customers', { name: 'Доверов Новый', phone: '+998 90 700 00 01', consent: true }, owner);
      await ok('POST', '/debts', { customerId: c1.id, amount: 1000, reason: 'Игра' }, opt);
      assert.equal((await ok('GET', `/trust/customers/${c1.id}`, undefined, owner)).on, false);

      // Настройки: уровни обязаны начинаться с 0, вес — в пределах, права — владелец и администратор
      assert.equal((await save({ levels: [{ name: 'А', min: 10 }, { name: 'Б', min: 50 }] })).status, 400);
      assert.equal((await save({ weights: { session_paid: 5000 } })).status, 400);
      assert.equal((await api('PUT', '/trust/settings', settings, opt)).status, 403);
      const on = await save({ on: true, debtMin: 20 });
      assert.equal(on.status, 200, JSON.stringify(on.data));
      assert.equal(on.data.on, true);

      // Включено: 0 баллов — кассиру отказ, администратору — только с причиной, она уходит в аудит
      const c2 = await ok('POST', '/customers', { name: 'Доверов Ноль', phone: '+998 90 700 00 02', consent: true }, owner);
      const denied = await api('POST', '/debts', { customerId: c2.id, amount: 1000 }, opt);
      assert.equal(denied.status, 403);
      assert.equal(denied.data.code, 'DEBT_TRUST');
      assert.match(denied.data.error, /не хватает 20/);
      const needReason = await api('POST', '/debts', { customerId: c2.id, amount: 1000 }, admin);
      assert.equal(needReason.data.code, 'DEBT_TRUST');
      assert.equal(needReason.data.field, 'overrideReason');
      await ok('POST', '/debts', { customerId: c2.id, amount: 1000, overrideReason: 'Знакомый владельца' }, admin);
      const ov = await pool.query(`SELECT note FROM audit_log WHERE action = 'debt.trust_override' AND entity_id = $1`, [c2.id]);
      assert.equal(ov.rows[0]?.note, 'Знакомый владельца');

      // Ручная поправка: нужна причина, баллы растут, долг открывается; журнал не меняется и не удаляется
      const c3 = await ok('POST', '/customers', { name: 'Доверов Друг', phone: '+998 90 700 00 03', consent: true }, owner);
      assert.equal((await api('POST', `/trust/customers/${c3.id}/adjust`, { delta: 25 }, opt)).status, 400);
      assert.equal((await api('POST', `/trust/customers/${c3.id}/adjust`, { delta: 25, reason: 'Привёл друга' }, operator)).status, 403);
      const adj = await ok('POST', `/trust/customers/${c3.id}/adjust`, { delta: 25, reason: 'Привёл друга' }, opt);
      assert.equal(adj.points, 25);
      assert.equal(adj.level, 'Новичок');
      assert.equal(adj.toNext, 25);
      assert.equal(adj.debtOpen, true);
      assert.equal(adj.entries[0].reason, 'Привёл друга');
      await ok('POST', '/debts', { customerId: c3.id, amount: 1000, reason: 'Игра' }, opt);
      await assert.rejects(pool.query(`UPDATE trust_entries SET delta = 99 WHERE customer_id = $1`, [c3.id]), /не меняются/);
      await assert.rejects(pool.query(`DELETE FROM trust_entries WHERE customer_id = $1`, [c3.id]), /не меняются/);
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'trust.adjust' AND entity_id = $1`, [c3.id])).rowCount);

      // Баллы по истории: оплаченная длинная сессия в непиковые часы даёт 2 + 3 + 5 + 2 + 3 = 15
      const c4 = await ok('POST', '/customers', { name: 'Доверов Игрок', phone: '+998 90 700 00 04', consent: true }, owner);
      const ownerId = (await pool.query(`SELECT id FROM users WHERE username = 'owner'`)).rows[0].id;
      await pool.query(
        `INSERT INTO sessions (business_id, station_id, status, started_at, ended_at, hourly_rate, minutes, amount, amount_final, opened_by, customer_id)
         SELECT 1, (SELECT id FROM stations WHERE business_id = 1 ORDER BY id LIMIT 1), 'closed', t, t + interval '200 minutes', 30000, 200, 100000, 100000, $1, $2
         FROM (SELECT (date_trunc('day', now() AT TIME ZONE $3) + interval '10 hours') AT TIME ZONE $3 AS t) x`,
        [ownerId, c4.id, tz],
      );
      const hist = await ok('GET', `/trust/customers/${c4.id}`, undefined, owner);
      assert.equal(hist.points, 15);
      const byKey = Object.fromEntries(hist.parts.map((p: { key: string; points: number }) => [p.key, p.points]));
      assert.deepEqual([byKey.session_paid, byKey.session_hours, byKey.session_long, byKey.session_offpeak, byKey.visit_weeks], [2, 3, 5, 2, 3]);
      assert.equal(hist.debtOpen, false);

      // Свой вес условия меняет баллы; вес по умолчанию в базе не хранится
      assert.equal((await save({ on: true, debtMin: 20, weights: { session_paid: 10 } })).status, 200);
      assert.equal((await ok('GET', `/trust/customers/${c4.id}`, undefined, owner)).points, 23);
      assert.equal((await save({ on: true, debtMin: 20, weights: { session_paid: 2 } })).status, 200);
      assert.deepEqual((await pool.query(`SELECT weights FROM trust_config WHERE business_id = 1`)).rows[0].weights, {});

      // Сводка: у кого сколько баллов, кто с долгом ниже порога; кассиру без прав на долги — нельзя
      const ovw = await ok('GET', '/trust/overview', undefined, owner);
      const row = (id: number) => ovw.rows.find((r: { id: number }) => r.id === id);
      assert.equal(row(c2.id).debtOpen, false);
      assert.equal(row(c2.id).debt, 1000);
      assert.equal(row(c3.id).points, 25);
      assert.equal(row(c3.id).debtOpen, true);
      assert.equal(row(c4.id).points, 15);
      assert.ok(ovw.debtorsBelow >= 2 && ovw.below >= ovw.debtorsBelow && ovw.total >= 4);
      assert.equal(ovw.byLevel.reduce((a: number, l: { count: number }) => a + l.count, 0), ovw.total);
      assert.ok(ovw.rows[0].debt > 0, 'должники — первыми');
      assert.equal((await api('GET', '/trust/overview', undefined, operator)).status, 403);

      // Условия всех отраслей выполняются без ошибок; ПК-зал считает свои сессии и пополнения
      const mods0 = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
      await setModules([...mods0, 'bookings', 'pchall', 'stations']);
      try {
        await pool.query(
          `INSERT INTO pc_sessions (business_id, ext_id, started_at, ended_at, minutes, amount, cash, customer_id)
           VALUES (1, 'trust-1', now() - interval '3 hours', now() - interval '1 hour', 120, 20000, 20000, $1)`,
          [c4.id],
        );
        const all = await ok('GET', `/trust/customers/${c4.id}`, undefined, owner);
        const keys = all.parts.map((p: { key: string }) => p.key);
        for (const k of ['session_paid', 'membership', 'tournament', 'booking_arrived', 'booking_no_show', 'pc_session', 'pc_topup', 'bar_purchase', 'debt_on_time']) assert.ok(keys.includes(k), `нет условия ${k}`);
        assert.equal(all.parts.find((p: { key: string }) => p.key === 'pc_session').count, 1);
        assert.equal(all.parts.find((p: { key: string }) => p.key === 'pc_hour').count, 2);
      } finally {
        await setModules(mods0);
        await pool.query(`DELETE FROM pc_sessions WHERE ext_id = 'trust-1'`);
      }

      // Модуль «Долги» выключен — баллов доверия нет совсем
      const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
      await setModules(mods.filter((m) => m !== 'debts'));
      try {
        assert.equal((await api('GET', '/trust/settings', undefined, owner)).data.code, 'MODULE_OFF');
      } finally {
        await setModules(mods);
      }
    } finally {
      await save({ on: false });
    }
  });
  test('долги: журнал неизменяем, балансы сходятся, лимиты, стоп-лист, исправление, «кому позвонить»', async () => {
    // Кассир с правом на долги
    await ok('POST', '/users', { username: 'opd', password: 'opd-password', fullName: 'Кассир Д', role: 'operator', permissions: ['session.start', 'session.close', 'bar.sell', 'shift.open', 'shift.close', 'debts.manage'] }, owner);
    const opd = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'opd', password: 'opd-password' }) })).json()).token;
    await pool.query(`UPDATE business_settings SET credit_limit_normal = 30000, debt_term_days = 7 WHERE business_id = 1`);
    // Лимит «Надёжного» не меньше «Обычного»; срок — не больше года
    const bs = await ok('GET', '/settings/business', undefined, owner);
    const putBs = (patch: object) => api('PUT', '/settings/business', { name: bs.name, phone: '', address: '', openTime: bs.openTime, closeTime: bs.closeTime, ...patch }, owner);
    assert.equal((await putBs({ creditLimitNormal: 50000, creditLimitReliable: 10000 })).data.field, 'creditLimitReliable');
    assert.equal((await putBs({ debtTermDays: 400 })).data.field, 'debtTermDays');
    const cust = await ok('POST', '/customers', { name: 'Лимитов', phone: '+998 90 111 22 33', consent: true }, owner);

    // Лимит: кассир — до лимита, дальше нельзя; администратор — только с причиной (в аудит)
    // Срок возврата: настоящая дата, не в прошлом; кассир — не дальше срока клуба
    assert.equal((await api('POST', '/debts', { customerId: cust.id, amount: 1000, dueDate: '2026-13-45' }, opd)).data.field, 'dueDate');
    assert.equal((await api('POST', '/debts', { customerId: cust.id, amount: 1000, dueDate: '2000-01-01' }, opd)).data.field, 'dueDate');
    assert.equal((await api('POST', '/debts', { customerId: cust.id, amount: 1000, dueDate: '2099-01-01' }, opd)).data.code, 'DUE_TOO_LONG');
    const d1 = await ok('POST', '/debts', { customerId: cust.id, amount: 20000, reason: 'Игра' }, opd);
    // Сегодня — по часам клуба, а не сервера: иначе вечером по UTC тест «уезжает» на день
    const due = (await pool.query(`SELECT due_date::text AS d, ((now() AT TIME ZONE $2)::date + 7)::text AS expected FROM debts WHERE id = $1`, [d1.id, process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent'])).rows[0];
    assert.equal(due.d, due.expected);
    const over = await api('POST', '/debts', { customerId: cust.id, amount: 15000 }, opd);
    assert.equal(over.status, 403);
    assert.equal(over.data.code, 'DEBT_LIMIT');
    const needReason = await api('POST', '/debts', { customerId: cust.id, amount: 15000 }, admin);
    assert.equal(needReason.data.field, 'overrideReason');
    await ok('POST', '/debts', { customerId: cust.id, amount: 15000, overrideReason: 'Постоянный клиент, вернёт в пятницу' }, admin);
    const ov = await pool.query(`SELECT note FROM audit_log WHERE action = 'debt.limit_override' AND entity_id = $1`, [cust.id]);
    assert.equal(ov.rows[0]?.note, 'Постоянный клиент, вернёт в пятницу');

    // Статус меняет только администратор и с причиной; стоп-лист закрывает долг кассиру
    const custBody = { name: 'Лимитов', phone: '+998 90 111 22 33' };
    assert.equal((await api('PUT', `/customers/${cust.id}`, { ...custBody, trustStatus: 'stop', statusReason: 'Не платит' }, opd)).status, 403);
    assert.equal((await api('PUT', `/customers/${cust.id}`, { ...custBody, trustStatus: 'stop' }, admin)).data.field, 'statusReason');
    await ok('PUT', `/customers/${cust.id}`, { ...custBody, trustStatus: 'stop', statusReason: 'Не платит' }, admin);
    assert.equal((await api('POST', '/debts', { customerId: cust.id, amount: 1000 }, opd)).data.code, 'DEBT_STOP_LIST');

    // Клиента с историей долгов нельзя скрыть — ни через API, ни напрямую в базе
    const hide = await api('PUT', `/customers/${cust.id}`, { ...custBody, isActive: false }, owner);
    assert.equal(hide.status, 400);
    await assert.rejects(pool.query(`DELETE FROM customers WHERE id = $1`, [cust.id]));

    // Журнал нельзя изменить или удалить даже владельцу базы; долги и платежи не удаляются
    await assert.rejects(pool.query(`UPDATE debt_ledger SET amount = 1 WHERE customer_id = $1`, [cust.id]), /Журнал долгов/);
    await assert.rejects(pool.query(`DELETE FROM debt_ledger WHERE customer_id = $1`, [cust.id]), /Журнал долгов/);
    await assert.rejects(pool.query(`DELETE FROM debts WHERE id = $1`, [d1.id]), /нельзя удалить/);
    await assert.rejects(pool.query(`UPDATE debts SET amount = amount + 1 WHERE id = $1`, [d1.id]), /новой записью/);
    await assert.rejects(pool.query(`DELETE FROM payments WHERE debt_id IS NOT NULL`), /нельзя удалить/);

    // Исправление ошибки — встречной записью с причиной; кассиру нельзя
    assert.equal((await api('POST', `/debts/${d1.id}/correct`, { amount: 5000, reason: 'Ошиблись в сумме' }, opd)).status, 403);
    const fixed = await ok('POST', `/debts/${d1.id}/correct`, { amount: 5000, reason: 'Ошиблись в сумме' }, admin);
    assert.equal(fixed.remaining, 15000);
    // Старый долг уменьшается не больше лимита списаний — иначе «исправление» обходило бы лимит
    await pool.query(`ALTER TABLE debts DISABLE TRIGGER debts_guard`);
    await pool.query(`UPDATE debts SET created_at = created_at - interval '3 days' WHERE id = $1`, [d1.id]);
    await pool.query(`ALTER TABLE debts ENABLE TRIGGER debts_guard`);
    await pool.query(`UPDATE users SET writeoff_limit = 1000 WHERE username = 'adm'`);
    const overLimit = await api('POST', `/debts/${d1.id}/correct`, { amount: 5000, reason: 'Ошиблись в сумме' }, admin);
    assert.equal(overLimit.data.code, 'WRITEOFF_LIMIT');
    await pool.query(`UPDATE users SET writeoff_limit = 100000 WHERE username = 'adm'`);
    const hist = await ok('GET', `/debts/customers/${cust.id}`, undefined, admin);
    const corr = hist.events.find((e: any) => e.type === 'correction');
    assert.equal(corr.amount, -5000);
    assert.equal(corr.title, 'Ошиблись в сумме');
    assert.equal(corr.user, 'Админ');
    assert.equal(hist.remaining, 30000);
    assert.equal(hist.events.at(-1).balance, 30000);
    assert.equal(hist.customer.trustStatus, 'stop');
    assert.ok(hist.customer.consentAt);

    // Оплата и её отмена тоже попадают в журнал
    await ok('POST', `/debts/customers/${cust.id}/pay`, { amount: 10000, method: 'cash' }, admin);
    const h2 = await ok('GET', `/debts/customers/${cust.id}`, undefined, admin);
    const pay = h2.events.find((e: any) => e.type === 'payment');
    await ok('POST', `/debts/payments/${pay.paymentId}/void`, { reason: 'Не та сумма' }, admin);
    const h3 = await ok('GET', `/debts/customers/${cust.id}`, undefined, admin);
    assert.equal(h3.remaining, 30000);
    assert.ok(h3.events.some((e: any) => e.type === 'correction' && e.title === 'Оплата отменена: Не та сумма'));
    assert.equal(h3.events.find((e: any) => e.paymentId === pay.paymentId && e.type === 'payment').canVoid, false);

    // Баланс по журналу совпадает с расчётом по долгам и оплатам — для всех клиентов
    const mismatch = await pool.query(`
      SELECT c.id FROM customers c
      LEFT JOIN (SELECT customer_id, SUM(amount) AS s FROM debt_ledger GROUP BY customer_id) l ON l.customer_id = c.id
      LEFT JOIN (SELECT d.customer_id, SUM(d.amount - d.written_off - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.debt_id = d.id AND p.voided_at IS NULL), 0)) AS s
                 FROM debts d WHERE d.voided_at IS NULL GROUP BY d.customer_id) x ON x.customer_id = c.id
      WHERE COALESCE(l.s, 0) <> COALESCE(x.s, 0)`);
    assert.deepEqual(mismatch.rows, []);

    // «Кому позвонить»: срок прошёл — клиент в списке; отметка о напоминании
    await pool.query(`UPDATE debts SET due_date = (now() AT TIME ZONE $2)::date - 3 WHERE id = $1`, [d1.id, process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent']);
    const calls = await ok('GET', '/debts/calls', undefined, opd);
    const row = calls.rows.find((r: any) => r.customerId === cust.id);
    assert.equal(row.overdueDays, 3);
    assert.equal(row.balance, 30000);
    await ok('POST', `/debts/customers/${cust.id}/reminded`, { channel: 'sms' }, opd);
    const calls2 = await ok('GET', '/debts/calls', undefined, opd);
    assert.ok(calls2.rows.find((r: any) => r.customerId === cust.id).lastReminderAt);
    assert.equal((await api('POST', `/debts/customers/${cust.id}/reminded`, { outcome: 'promised' }, opd)).data.field, 'promiseDate');
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await ok('POST', `/debts/customers/${cust.id}/reminded`, { channel: 'call', outcome: 'promised', promiseDate: tomorrow }, opd);
    const calls3 = await ok('GET', '/debts/calls', undefined, opd);
    const reminded = calls3.rows.find((r: any) => r.customerId === cust.id);
    assert.equal(reminded.lastReminderOutcome, 'promised');
    assert.equal(reminded.lastReminderPromiseDate, tomorrow);

    // Кредитная история и подсказка статуса
    const card = await ok('GET', `/customers/${cust.id}`, undefined, admin);
    assert.equal(card.credit.currentOverdueDays, 3);
    assert.equal(card.credit.suggestedStatus, 'watch');
    assert.equal(card.limit, 30000);
  });

  test('много клубов: суперадмин регистрирует клуб, но не видит данных; клубы не видят друг друга', async () => {
    const loginAs = async (username: string, password: string) => {
      const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      return { status: r.status, data: (await r.json()) as any };
    };
    const root = (await loginAs('root', 'root-password-1')).data;
    assert.equal(root.user.role, 'superadmin');
    assert.equal(root.user.businessId, null);
    // Данные клубов суперадмину закрыты
    await assert.rejects(rpc(root.token).club.stations.list(), rpcFails(403, 'PLATFORM_ONLY'));
    assert.equal((await api('GET', '/customers', undefined, root.token)).data.code, 'PLATFORM_ONLY');
    // А платформа закрыта владельцу клуба
    assert.equal((await api('GET', '/platform/businesses', undefined, owner)).status, 403);

    // Логин уникален во всей системе
    const dupLogin = await api('POST', '/platform/businesses', { name: 'Клуб 2', ownerUsername: 'ADM', ownerFullName: 'Х' }, root.token);
    assert.equal(dupLogin.status, 409);
    const created = await ok('POST', '/platform/businesses', { name: 'Клуб 2', ownerUsername: 'own2', ownerFullName: 'Второй владелец' }, root.token);
    assert.match(created.owner.tempPassword, /^[a-z2-9]{5}-[a-z2-9]{5}$/);
    const businesses = await ok('GET', '/platform/businesses', undefined, root.token);
    assert.equal(businesses.length, 2);
    assert.equal(businesses[1].owner.username, 'own2');
    assert.equal(businesses[1].owner.mustChangePassword, true);
    assert.equal(Object.keys(businesses[1]).includes('revenue'), false);

    // Временный пароль: до смены — только смена пароля
    const first = (await loginAs('own2', created.owner.tempPassword)).data;
    assert.equal(first.user.mustChangePassword, true);
    assert.equal((await api('GET', '/customers', undefined, first.token)).data.code, 'PASSWORD_CHANGE_REQUIRED');
    await assert.rejects(rpc(first.token).club.stations.list(), rpcFails(403, 'PASSWORD_CHANGE_REQUIRED'));
    await ok('POST', '/auth/change-password', { currentPassword: created.owner.tempPassword, newPassword: 'own2-password' }, first.token);
    const own2 = (await loginAs('own2', 'own2-password')).data.token;

    // Новый клуб начинает без модулей: окно первого входа, владелец выбирает сам
    const me2 = await ok('GET', '/auth/me', undefined, own2);
    assert.equal(me2.onboardingDone, false);
    assert.deepEqual(me2.modules, []);
    await assert.rejects(rpc(own2).club.stations.list(), rpcFails(403, 'MODULE_OFF'));
    await ok('POST', '/settings/onboarding', { name: 'Клуб 2', modules: ['stations', 'shifts'] }, own2);
    const me2b = await ok('GET', '/auth/me', undefined, own2);
    assert.equal(me2b.onboardingDone, true);
    assert.deepEqual(me2b.modules, ['stations', 'shifts']);
    assert.equal((await api('GET', '/products', undefined, own2)).data.code, 'MODULE_OFF');

    // Пустой клуб: ни точек, ни клиентов, ни сотрудников, ни аудита первого клуба
    assert.equal((await rpc(own2).club.stations.list()).length, 0);
    assert.equal((await ok('GET', '/customers', undefined, own2)).length, 0);
    // «Долги» в этом клубе не включены — сервер их не выполняет
    assert.equal((await api('GET', '/debts/debtors', undefined, own2)).data.code, 'MODULE_OFF');
    const staff = await ok('GET', '/users', undefined, own2);
    assert.deepEqual(staff.users.map((u: any) => u.username), ['own2']);
    const audit2 = await rpc(own2).audit.list({});
    assert.ok(audit2.rows.length > 0 && audit2.rows.every((e) => e.action.startsWith('platform.') || e.action.startsWith('settings.')));
    const biz = await ok('GET', '/settings/business', undefined, own2);
    assert.equal(biz.name, 'Клуб 2');

    // Чужие записи по номеру недоступны — ни прочитать, ни изменить
    const business1Customer = (await pool.query(`SELECT id FROM customers WHERE business_id = 1 LIMIT 1`)).rows[0].id;
    assert.equal((await api('GET', `/customers/${business1Customer}`, undefined, own2)).status, 404);
    assert.equal((await api('GET', `/debts/customers/${business1Customer}`, undefined, own2)).data.code, 'MODULE_OFF');
    const hijack = await rpcError(rpc(own2).club.stations.save({ id: 1, name: 'Взлом', hourlyRate: 1 }));
    assert.equal(hijack?.status, 404);
    assert.equal((await pool.query(`SELECT name FROM stations WHERE id = 1`)).rows[0].name, 'PS 1');

    // Свои данные второго клуба живут отдельно: своя точка, своя смена параллельно со сменой клуба 1
    await ok('POST', '/users', { username: 'op2', password: 'op2-password', fullName: 'Кассир 2', role: 'operator' }, own2);
    assert.equal((await api('POST', '/users', { username: 'own3', password: 'own3-password', fullName: 'Х', role: 'owner' }, own2)).data.code, 'ONE_OWNER');
    const st2 = await rpc(own2).club.stations.save({ name: 'Стол А', hourlyRate: 20000 });
    const op2 = (await loginAs('op2', 'op2-password')).data.token;
    await rpc(op2).shifts.open({ cashStart: 0 });
    assert.equal((await asApi(rpc(op2).club.sessions.start({ stationId: 1 }))).status, 404);
    const s2 = await rpc(op2).club.sessions.start({ stationId: st2.id });
    assert.equal((await pool.query(`SELECT business_id FROM sessions WHERE id = $1`, [s2.id])).rows[0].business_id, created.id);
    assert.ok(!(await rpc().club.stations.list()).some((x) => x.id === st2.id));
    // Без модуля «Долги» закрыть сессию в долг нельзя, даже запросом в обход интерфейса
    await age(s2.id, 30);
    assert.equal((await asApi(rpc(op2).club.sessions.close({ id: s2.id, settlement: { payments: [], debt: { customerName: 'Обход' } } }))).data.code, 'MODULE_OFF');
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM debts WHERE business_id = $1`, [created.id])).rows[0].n, 0);
    // Связанные модули: бот без долгов и бронь без точек не включаются
    const noDebts = await api('PUT', '/settings/modules', { modules: ['stations', 'shifts', 'telegram'] }, own2);
    assert.equal(noDebts.status, 400);
    assert.equal(noDebts.data.field, 'modules');
    assert.equal((await api('PUT', '/settings/modules', { modules: ['shifts', 'bookings'] }, own2)).status, 400);
    // Модуль с незакрытой работой выключить нельзя
    assert.equal((await api('PUT', '/settings/modules', { modules: ['shifts'] }, own2)).data.code, 'MODULE_BUSY');

    // Клуб «только долги»: без точек, бара и смен — долг принимается и оплачивается без смены
    const c3 = await ok('POST', '/platform/businesses', { name: 'Клуб 3', ownerUsername: 'own3debts', ownerFullName: 'Третий' }, root.token);
    const t3 = (await loginAs('own3debts', c3.owner.tempPassword)).data.token;
    await ok('POST', '/auth/change-password', { currentPassword: c3.owner.tempPassword, newPassword: 'own3-password' }, t3);
    const own3 = (await loginAs('own3debts', 'own3-password')).data.token;
    assert.equal((await api('POST', '/settings/onboarding', { name: 'Клуб 3', modules: ['telegram'] }, own3)).data.field, 'modules');
    await ok('POST', '/settings/onboarding', { name: 'Клуб 3', modules: ['debts'] }, own3);
    // С включёнными «Долгами» чужой клиент всё равно не виден
    assert.equal((await api('GET', `/debts/customers/${business1Customer}`, undefined, own3)).status, 404);
    assert.equal((await api('GET', '/products', undefined, own3)).data.code, 'MODULE_OFF');
    await assert.rejects(rpc(own3).club.stations.list(), rpcFails(403, 'MODULE_OFF'));
    await assert.rejects(rpc(own3).shifts.current(), rpcFails(403, 'MODULE_OFF'));
    await assert.rejects(rpc(own3).expenses.list({}), rpcFails(403, 'MODULE_OFF'));
    // Владелец сам долг не записывает — это делает кассир с правом на долги
    assert.equal((await api('POST', '/debts', { customerName: 'Сардор', amount: 15000 }, own3)).status, 403);
    await ok('POST', '/users', { username: 'op3debts', password: 'op3-password', fullName: 'Кассир 3', role: 'operator', permissions: ['session.close', 'debts.manage'] }, own3);
    const op3 = (await loginAs('op3debts', 'op3-password')).data.token;
    const d3 = await ok('POST', '/debts', { customerName: 'Сардор', phone: '+998 93 555 66 77', amount: 15000, reason: 'Игра' }, op3);
    const paid3 = await ok('POST', `/debts/customers/${d3.customerId}/pay`, { amount: 5000, method: 'cash' }, op3);
    assert.equal(paid3.remaining, 10000);
    assert.equal((await pool.query(`SELECT shift_id FROM payments WHERE debt_id = $1`, [d3.id])).rows[0].shift_id, null);
    const sum3 = await ok('GET', '/summary', undefined, own3);
    assert.equal(sum3.debts.total, 10000);
    assert.equal(sum3.debts.unapprovedTotal, 5000);
    // «Не сходится» — с комментарием; потом можно утвердить
    const a3 = (await ok('GET', '/debts/approvals', undefined, own3)).rows[0];
    assert.equal((await api('POST', `/debts/approvals/${a3.paymentId}/dispute`, { note: '' }, own3)).data.field, 'note');
    await ok('POST', `/debts/approvals/${a3.paymentId}/dispute`, { note: 'В кассе на 5000 меньше' }, own3);
    const disputed = (await ok('GET', '/debts/approvals', undefined, own3)).rows[0];
    assert.equal(disputed.status, 'disputed');
    assert.equal(disputed.note, 'В кассе на 5000 меньше');
    await ok('POST', '/debts/approvals/approve', { paymentIds: [a3.paymentId] }, own3);
    assert.equal((await ok('GET', '/debts/approvals', undefined, own3)).rows.length, 0);
    // «Только что» в клубе без точек: погашения и долги, без чужих событий
    const act3 = await ok('GET', '/reports/activity', undefined, own3);
    assert.ok(act3.rows.length > 0 && act3.rows.every((x: any) => ['repay', 'debt'].includes(x.kind)), JSON.stringify(act3.rows));
    // Поиск в клубе без точек и бара: только клиенты, и только свои
    const s3 = await ok('GET', '/search?q=%D0%A1%D0%B0%D1%80', undefined, own3);
    assert.deepEqual([s3.stations.length, s3.products.length, s3.sessions.length], [0, 0, 0]);
    assert.ok(s3.customers.length >= 1 && s3.customers.every((c: any) => c.name.startsWith('Сар')), JSON.stringify(s3.customers));
    assert.equal((await ok('GET', '/search?q=PS', undefined, own3)).stations.length, 0);
    // Пока клиенты должны, «Долги» не выключить — иначе долги пропали бы из виду
    assert.equal((await api('PUT', '/settings/modules', { modules: [] }, own3)).data.code, 'MODULE_BUSY');

    // Опрос без лишнего трафика: данные не изменились — 304 без тела; изменились — снова 200.
    // Сводка клуба без точек, смен и бара их не считает; время сервера — в заголовке, не в теле
    const get = (path: string, etag?: string) =>
      // Как клиент: fetch с If-None-Match сам добавил бы Cache-Control: no-cache, и Express ответил бы целиком
      fetch(base + path, { headers: { Authorization: `Bearer ${own3}`, ...(etag ? { 'If-None-Match': etag, 'Cache-Control': 'max-age=0' } : {}) } });
    const p1 = await get('/summary');
    const sumEtag = p1.headers.get('etag')!;
    assert.ok(sumEtag);
    assert.equal(p1.headers.get('cache-control'), 'no-store');
    assert.ok(p1.headers.get('x-server-now'));
    const body1 = await p1.json();
    assert.equal(body1.serverNow, undefined);
    assert.deepEqual(body1.stations, { total: 0, busy: 0, timeUp: 0, paused: 0 });
    assert.equal(body1.shift, null);
    const p2 = await get('/summary', sumEtag);
    assert.equal(p2.status, 304);
    assert.equal(await p2.text(), '');
    assert.ok(p2.headers.get('x-server-now'));
    // Номер запроса: свой у каждого ответа, а номер от прокси (Render — rndr-id) сохраняется, если он безопасного вида
    assert.match(p1.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
    assert.notEqual(p1.headers.get('x-request-id'), p2.headers.get('x-request-id'));
    const withId = await fetch(base + '/health', { headers: { 'rndr-id': 'abc-123-def' } });
    assert.equal(withId.headers.get('x-request-id'), 'abc-123-def');
    const badId = await fetch(base + '/health', { headers: { 'X-Request-Id': 'a b<script>' } });
    assert.match(badId.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
    await ok('POST', `/debts/customers/${d3.customerId}/pay`, { amount: 1000, method: 'card' }, op3);
    const p3 = await get('/summary', sumEtag);
    assert.equal(p3.status, 200);
    assert.equal((await p3.json()).debts.unapprovedTotal, 1000);

    // Блокировка клуба: вход и уже выданные токены перестают работать; разблокировка возвращает доступ
    await ok('POST', `/platform/businesses/${created.id}/block`, { reason: 'Не оплачено' }, root.token);
    assert.equal((await loginAs('own2', 'own2-password')).data.code, 'BUSINESS_BLOCKED');
    assert.equal((await api('GET', '/customers', undefined, op2)).data.code, 'BUSINESS_BLOCKED');
    await assert.rejects(rpc(op2).club.stations.list(), rpcFails(403, 'BUSINESS_BLOCKED'));
    assert.ok((await rpc().club.stations.list()).length > 0);
    await ok('POST', `/platform/businesses/${created.id}/unblock`, {}, root.token);

    // Сброс пароля владельца: новый временный пароль и запись в журнале клуба
    const reset = await ok('POST', `/platform/businesses/${created.id}/reset-owner-password`, {}, root.token);
    assert.equal((await loginAs('own2', 'own2-password')).status, 401);
    const again = (await loginAs('own2', reset.owner.tempPassword)).data;
    assert.equal(again.user.mustChangePassword, true);
    const log = await pool.query(`SELECT business_id FROM audit_log WHERE action = 'platform.owner_password_reset'`);
    assert.deepEqual(log.rows.map((r) => r.business_id), [created.id]);
  });

  test('брони: пересечения запрещены, стол держится под бронь, «пришёл» превращает бронь в сессию, неявки', { skip: nearMidnight }, async () => {
    // Модуль включает владелец; бронируют кассир и администратор, владелец только смотрит
    const mods = (await ok('GET', '/auth/me', undefined, owner)).modules as string[];
    const bk = (t = operator) => rpc(t).club.bookings;
    await assert.rejects(bk(owner).day({}), rpcFails(403, 'MODULE_OFF'));
    assert.equal((await api('PUT', '/settings/modules', { modules: ['bar', 'bookings'] }, owner)).data.field, 'modules');
    await ok('PUT', '/settings/modules', { modules: [...mods, 'bookings'] }, owner);
    const stA = await rpc(owner).club.stations.save({ name: 'Бронь A', zone: 'B', hourlyRate: 60000, sortOrder: 50 });
    const stB = await rpc(owner).club.stations.save({ name: 'Бронь B', zone: 'B', hourlyRate: 60000, sortOrder: 51 });
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });

    const inMin = (m: number) => ({ startsAt: new Date(Date.now() + m * 60_000).toISOString() });
    const booking = { stationId: stA.id, customerName: 'Бронь Клиент', phone: '+998 90 777 88 99', ...inMin(60), minutes: 60 };
    await assert.rejects(bk(owner).save(booking), rpcFails(403));
    const b1 = await bk().save(booking);
    assert.equal(b1.status, 'booked');
    assert.equal(b1.minutes, 60);
    // Пересечение и прошлое время
    await assert.rejects(bk().save({ ...booking, ...inMin(90) }), rpcFails(409, 'BOOKING_OVERLAP'));
    assert.equal((await rpcError(bk().save({ ...booking, ...inMin(-60) })))?.body.field, 'startsAt');
    assert.equal((await rpcError(bk().save({ ...booking, ...inMin(60 * 24 * 400) })))?.body.field, 'startsAt');
    assert.equal((await rpcError(bk().save({ ...booking, minutes: 5 })))?.body.field, 'minutes');

    // Клиент без брони: «без лимита» за 2 часа до брони — нельзя; «по времени» — только до её начала
    assert.equal((await asApi(rpc().club.sessions.start({ stationId: stA.id }))).data.code, 'BOOKING_SOON');
    assert.equal((await asApi(rpc().club.sessions.start({ stationId: stA.id, mode: 'time', minutes: 90 }))).data.code, 'BOOKING_SOON');
    const walk = await rpc().club.sessions.start({ stationId: stA.id, mode: 'time', minutes: 30 });
    // Продлить за начало брони нельзя
    assert.equal((await asApi(rpc().club.sessions.extend({ id: walk.id, minutes: 60 }))).data.code, 'BOOKING_SOON');
    await rpc().club.sessions.cancel({ id: walk.id });

    // Бронь началась — стол держится для клиента; «Пришёл» — старт по брони
    const b2 = await bk().save({ ...booking, stationId: stB.id, ...inMin(0), minutes: 120 });
    assert.equal((await asApi(rpc().club.sessions.start({ stationId: stB.id, mode: 'time', minutes: 30 }))).data.code, 'BOOKED_NOW');
    const sum = await ok('GET', '/summary', undefined, owner);
    assert.ok(sum.bookings.upcoming.some((x: any) => x.id === b2.id && x.waiting));
    const s2 = await rpc().club.sessions.start({ stationId: stB.id, mode: 'time', minutes: 120, bookingId: b2.id });
    assert.equal(s2.customerName, 'Бронь Клиент');
    const day = await bk(owner).day({});
    assert.equal(day.rows.find((x) => x.id === b2.id)?.status, 'arrived');
    assert.equal((await asApi(rpc().club.sessions.start({ stationId: stB.id, bookingId: b2.id }))).data.code, 'BOOKING_CLOSED');
    await rpc().club.sessions.cancel({ id: s2.id });

    // Точку с бронями не выключить
    assert.equal((await rpcError(rpc(owner).club.stations.save({ id: stA.id, name: 'Бронь A', zone: 'B', hourlyRate: 60000, groupEnabled: false, isActive: false, sortOrder: 50, icon: 'station' })))?.body.code, 'HAS_BOOKINGS');

    // Неявка: прошло «не пришёл» минут — бронь закрывается сама, стол свободен
    const b3 = await bk().save({ ...booking, stationId: stB.id, ...inMin(5), minutes: 30 });
    await pool.query(`UPDATE bookings SET starts_at = now() - interval '40 minutes', ends_at = now() - interval '10 minutes' WHERE id = $1`, [b3.id]);
    const after = await bk(owner).day({});
    assert.equal(after.rows.find((x) => x.id === b3.id)?.status, 'no_show');

    // Отмена — с причиной; изменить закрытую бронь нельзя
    await assert.rejects(bk().cancel({ id: b1.id, reason: 'x' }), rpcFails(400, 'VALIDATION', 'reason'));
    await bk().cancel({ id: b1.id, reason: 'Клиент перенёс' });
    assert.equal((await rpcError(bk().save({ ...booking, id: b1.id })))?.body.code, 'BOOKING_CLOSED');

    // История клиента и отчёт
    const hist = await bk(owner).ofCustomer({ customerId: b1.customerId! });
    assert.deepEqual([hist.total, hist.arrived, hist.noShow, hist.cancelled], [3, 1, 1, 1]);
    const rep = await ok('GET', '/reports', undefined, owner);
    assert.equal(rep.bookings.total >= 2, true);
    // Журнал
    const log = await pool.query(`SELECT action FROM audit_log WHERE entity = 'booking' ORDER BY id`);
    for (const a of ['booking.create', 'booking.arrive', 'booking.no_show', 'booking.cancel']) assert.ok(log.rows.some((r) => r.action === a), a);
    // «Без лимита» (VIP): стол держится до закрытия клуба, старт по брони — без лимита, оплата по факту
    const tzName = process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent';
    const closeBefore = (await pool.query(`SELECT close_time FROM business_settings WHERE business_id = 1`)).rows[0].close_time;
    await pool.query(`UPDATE business_settings SET close_time = ((now() + interval '6 hours') AT TIME ZONE $1)::time WHERE business_id = 1`, [tzName]);
    const vip = await bk().save({ stationId: stB.id, customerName: 'VIP Гость', ...inMin(10), unlimited: true });
    assert.equal(vip.unlimited, true);
    assert.ok(vip.minutes > 300 && vip.minutes <= 360, String(vip.minutes));
    assert.equal((await rpcError(bk().save({ ...booking, stationId: stB.id, ...inMin(180) })))?.body.code, 'BOOKING_OVERLAP');
    assert.equal((await rpcError(bk().save({ ...booking, stationId: stB.id, ...inMin(30), minutes: undefined })))?.body.field, 'minutes');
    const vipSession = await rpc().club.sessions.start({ stationId: stB.id, bookingId: vip.id });
    assert.equal(vipSession.mode, 'unlimited');
    await rpc().club.sessions.cancel({ id: vipSession.id });
    await pool.query(`UPDATE business_settings SET close_time = $1 WHERE business_id = 1`, [closeBefore]);

    // Мини-календарь: брони по дням месяца, отменённые не считаются; месяц — строго YYYY-MM
    const tz = process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent';
    const month = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
    const cal = await bk(owner).month({ month });
    const calTotal = cal.days.reduce((n, d) => n + d.booked + d.done, 0);
    const dbTotal = (
      await pool.query(
        `SELECT COUNT(*)::int AS n FROM bookings WHERE business_id = 1 AND status <> 'cancelled' AND to_char(starts_at AT TIME ZONE $1, 'YYYY-MM') = $2`,
        [tz, month],
      )
    ).rows[0].n;
    assert.equal(calTotal, dbTotal);
    for (const bad of ['2026-13', '2026-1', "2026-01'--", '', '2026-01-01']) {
      await assert.rejects(bk(owner).month({ month: bad }), rpcFails(400), bad);
    }

    // Выключить модуль, пока есть ожидаемые брони, нельзя
    await bk().save({ ...booking, ...inMin(300) });
    assert.equal((await api('PUT', '/settings/modules', { modules: mods }, owner)).data.code, 'MODULE_BUSY');
  });
  test('план зала: этажи, комнаты и место точек сохраняются целиком, с проверками', async () => {
    const plan = (token = operator) => rpc(token).club.plan;
    assert.deepEqual(await plan().get(), { floors: [], placements: [] });
    const floor = (key: string, extra: object = {}): any => ({
      key,
      name: '2 этаж',
      hint: 'PlayStation',
      w: 24,
      h: 16,
      rooms: [{ id: 'r1', name: 'PS 1', type: 'ps', x: 0, y: 11, w: 8.5, h: 5 }],
      items: [{ id: 'd1', kind: 'door', label: 'Вход', x: 23.6, y: 8, w: 0.4, h: 2 }],
      ...extra,
    });
    const place = (stationId: number, floorKey: string, x = 2, y = 12) => ({ stationId, floorKey, x, y, w: 4, h: 3, rot: 2 });

    // Кассир смотрит план, но не меняет его
    await assert.rejects(plan().save({ floors: [floor('new-a')], placements: [] }), rpcFails(403));

    const saved = await plan(owner).save({ floors: [floor('new-a')], placements: [place(1, 'new-a')] });
    assert.equal(saved.floors.length, 1);
    const f1 = saved.floors[0];
    assert.deepEqual([f1.name, f1.w, f1.h, f1.rooms[0].name, f1.items[0].kind], ['2 этаж', 24, 16, 'PS 1', 'door']);
    assert.deepEqual(saved.placements, [{ stationId: 1, floorId: f1.id, x: 2, y: 12, w: 4, h: 3, rot: 2 }]);
    assert.deepEqual(await plan().get(), saved);
    assert.equal((await pool.query('SELECT business_id FROM floors WHERE id = $1', [f1.id])).rows[0].business_id, 1);

    // Проверки: за стенами этажа, несуществующий этаж, чужая точка, повтор, кривой id
    const bad = async (body: object, field: string) => {
      const e = await rpcError(plan(owner).save(body as never));
      assert.equal(e?.status, 400, JSON.stringify(e?.body));
      assert.equal(e?.body.field, field, JSON.stringify(e?.body));
    };
    // Свой текст схемы — как есть; без русского текста у схемы (ширина строкой) — текст функции «Неверный план» (meta.invalid)
    assert.equal((await rpcError(plan(owner).save({ floors: [floor('new-a', { items: [{ id: '<script>', kind: 'door', x: 1, y: 1, w: 1, h: 1 }] })], placements: [] })))?.message, 'Неверный id элемента плана');
    assert.equal((await rpcError(plan(owner).save({ floors: [floor('new-a', { w: 'широкий' })], placements: [] })))?.message, 'Неверный план');
    await bad({ floors: [floor('new-a', { rooms: [{ id: 'r1', name: 'Х', type: 'ps', x: 20, y: 0, w: 8, h: 4 }] })], placements: [] }, 'rooms');
    await bad({ floors: [floor('new-a')], placements: [place(1, 'new-a', 22, 2)] }, 'placements');
    await bad({ floors: [floor('new-a')], placements: [place(1, 'new-b')] }, 'placements');
    await bad({ floors: [floor('new-a')], placements: [place(999999, 'new-a')] }, 'placements');
    await bad({ floors: [floor('new-a')], placements: [place(1, 'new-a'), place(1, 'new-a', 10)] }, 'placements');
    await bad({ floors: [floor('new-a', { items: [{ id: '<script>', kind: 'door', x: 1, y: 1, w: 1, h: 1 }] })], placements: [] }, 'floors');
    assert.deepEqual(await plan().get(), saved, 'неудачное сохранение ничего не меняет');

    // Старый этаж по id + новый; точка переезжает на новый этаж
    const two = await plan(owner).save({ floors: [floor(String(f1.id)), floor('new-b', { name: 'Подвал', rooms: [], items: [] })], placements: [place(1, 'new-b'), place(2, String(f1.id))] });
    assert.equal(two.floors[0].id, f1.id);
    const basement = two.floors[1].id;
    assert.deepEqual(two.placements.map((p) => [p.stationId, p.floorId]), [[1, basement], [2, f1.id]]);

    // Удалили этаж — его точки уходят «не на план», сами точки остаются
    const one = await plan(owner).save({ floors: [floor(String(f1.id))], placements: [place(2, String(f1.id))] });
    assert.equal(one.floors.length, 1);
    assert.deepEqual(one.placements.map((p) => p.stationId), [2]);
    assert.equal((await pool.query('SELECT floor_id FROM stations WHERE id = 1')).rows[0].floor_id, null);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM floors')).rows[0].n, 1);
    assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'plan.update'`)).rowCount! >= 3);

    // План больше не нужен — пустой план
    await plan(owner).save({ floors: [], placements: [] });
    assert.deepEqual(await plan().get(), { floors: [], placements: [] });
  });

  test('сообщения о сбоях: в группу Telegram, без повторов одной ошибки, без данных запроса; /chatid и пробное сообщение', async () => {
    const tgLib = await import('./core/telegram/index.js');
    const alerts = await import('./core/alerts/index.js');
    const calls: Array<{ method: string; body: any }> = [];
    tgLib.setTelegramSender(async (method, body) => {
      calls.push({ method, body });
      return { ok: true, result: {} };
    });
    alerts.resetAlerts();
    try {
      const err = new Error('нет связи <с базой>');
      await alerts.reportFailure('ошибка запроса', err, { method: 'POST', path: '/api/sales/15', businessId: 1, userId: 3 });
      // Та же ошибка на другом номере записи — та же самая, повторно не шлём
      await alerts.reportFailure('ошибка запроса', err, { method: 'POST', path: '/api/sales/16', businessId: 1, userId: 3 });
      assert.equal(calls.length, 1);
      const text = String(calls[0].body.text);
      assert.equal(calls[0].body.chat_id, '-100777');
      assert.match(text, /Сбой Tillo/);
      assert.match(text, /нет связи &lt;с базой&gt;/);
      assert.match(text, /POST \/api\/sales\/15/);
      assert.match(text, /бизнес #1, сотрудник #3/);
      // Другая ошибка — отдельное сообщение
      await alerts.reportFailure('очередь фискальных чеков', new TypeError('x is undefined'));
      assert.equal(calls.length, 2);

      // Администратор системы видит, что сообщения включены, и шлёт пробное
      const root = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'root', password: 'root-password-1' }) })).json()).token;
      assert.deepEqual(await ok('GET', '/platform/alerts', undefined, root), { enabled: true, bot: true, group: true });
      assert.deepEqual(await ok('POST', '/platform/alerts/test', {}, root), { ok: true });
      assert.match(String(calls.at(-1)!.body.text), /Проверка/);
      assert.equal((await api('GET', '/platform/alerts', undefined, owner)).status, 403);

      // В группе бот отвечает только на /chatid — номером группы
      const hook = (u: object) =>
        fetch(base + '/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': tgLib.webhookSecret() }, body: JSON.stringify({ update_id: 1, ...u }) });
      const group = { id: -100555, type: 'supergroup' };
      const before = calls.length;
      await hook({ message: { message_id: 1, chat: group, from: { id: 1, first_name: 'А' }, text: '/start' } });
      assert.equal(calls.length, before);
      await hook({ message: { message_id: 2, chat: group, from: { id: 1, first_name: 'А' }, text: '/chatid@tillo_bot' } });
      assert.equal(calls.at(-1)!.body.chat_id, -100555);
      assert.match(String(calls.at(-1)!.body.text), /-100555/);
    } finally {
      tgLib.setTelegramSender(null);
      alerts.resetAlerts();
    }
  });

  test('telegram-бот: привязка по своему номеру, долги, история, уведомления без дублей', async () => {
    const tgLib = await import('./core/telegram/index.js');
    const { telegramTick } = await import('./core/telegram/index.js');
    const calls: Array<{ method: string; body: any }> = [];
    let blockChat: number | null = null;
    tgLib.setTelegramSender(async (method, body) => {
      calls.push({ method, body });
      if (method === 'sendMessage' && body.chat_id == blockChat) return { ok: false, error_code: 403, description: 'blocked' };
      return { ok: true, result: {} };
    });
    const texts = () => calls.filter((c) => c.method === 'sendMessage').map((c) => String(c.body.text));
    const lastText = () => texts().at(-1) ?? '';
    const hook = (u: object, secret = tgLib.webhookSecret()) =>
      fetch(base + '/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret }, body: JSON.stringify({ update_id: 1, ...u }) });
    const chat = { id: 5551, type: 'private' };
    const from = { id: 5551, first_name: 'Тимур' };
    const msg = (extra: object) => hook({ message: { message_id: 1, chat, from, ...extra } });

    try {
      // Клиент клуба с долгом
      const cust = await ok('POST', '/customers', { name: 'Тимур Бот', phone: '+998 93 777 66 55', consent: true }, owner);
      await ok('POST', '/debts', { customerId: cust.id, amount: 12000, reason: 'Бар' }, admin);

      // Чужой секрет — отказ
      assert.equal((await hook({ message: { message_id: 1, chat, from, text: '/start' } }, 'wrong')).status, 401);

      // Без привязки — просим номер кнопкой
      await msg({ text: '/start' });
      assert.match(lastText(), /Поделиться номером/);
      assert.equal(calls.at(-1)!.body.reply_markup.keyboard[0][0].request_contact, true);

      // Чужой контакт не принимаем
      await msg({ contact: { phone_number: '998937776655', user_id: 999 } });
      assert.match(lastText(), /Чужой контакт/);
      assert.equal((await pool.query('SELECT 1 FROM telegram_links WHERE chat_id = $1', [chat.id])).rowCount, 0);

      // Свой номер — привязка и сразу долги
      calls.length = 0;
      await msg({ contact: { phone_number: '+998937776655', user_id: from.id, first_name: 'Тимур' } });
      assert.match(texts()[0], /Готово/);
      assert.match(texts()[0], /Тимур Бот/);
      assert.match(texts()[1], /Долг: <b>12\s000 сум<\/b>/);
      assert.match(texts()[1], /Вернуть до/);
      // Стандартные напоминания: по воскресеньям в 10:00
      const def = (await pool.query('SELECT weekly_dow, notify_hour FROM telegram_links WHERE chat_id = $1', [chat.id])).rows[0];
      assert.deepEqual([def.weekly_dow, def.notify_hour], [7, 10]);

      // История
      await msg({ text: '📜 История' });
      assert.match(lastText(), /Бар/);
      assert.match(lastText(), /\+12\s000 сум/);

      // Клуб выключил модуль «Telegram-бот» — его записи клиенту в боте не видны; включил — снова видны
      const mods1 = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
      await pool.query(`UPDATE business_settings SET modules = array_remove(modules, 'telegram') WHERE business_id = 1`);
      try {
        await msg({ text: '💰 Мои долги' });
        assert.match(lastText(), /записей в клубах пока нет/);
        assert.doesNotMatch(lastText(), /12\s000/);
      } finally {
        await pool.query(`UPDATE business_settings SET modules = $1 WHERE business_id = 1`, [mods1]);
      }
      await msg({ text: '💰 Мои долги' });
      assert.match(lastText(), /Долг: <b>12\s000 сум/);

      // Таблица привязок не видна роли приложения вне системного режима
      assert.equal((await appPool.query('SELECT * FROM telegram_links')).rowCount, 0);

      // Настройки уведомлений: выключить «каждую неделю»
      await msg({ text: '/notify' });
      assert.ok(calls.at(-1)!.body.reply_markup.inline_keyboard.length >= 5);
      await hook({ callback_query: { id: 'cb1', from, data: 'n:weekly', message: { message_id: 7, chat } } });
      assert.equal((await pool.query('SELECT notify_weekly FROM telegram_links WHERE chat_id = $1', [chat.id])).rows[0].notify_weekly, false);
      const edit = calls.find((c) => c.method === 'editMessageText');
      assert.match(edit!.body.reply_markup.inline_keyboard[0][0].text, /⬜️ Каждую неделю/);

      // Оплата — мгновенное уведомление, повторно не приходит
      await ok('POST', `/debts/customers/${cust.id}/pay`, { amount: 5000, method: 'cash' }, admin);
      calls.length = 0;
      await telegramTick();
      assert.ok(texts().some((t) => /Принята оплата <b>5\s000 сум<\/b>/.test(t) && /Остаток долга: <b>7\s000 сум/.test(t)), texts().join('\n---\n'));
      calls.length = 0;
      await telegramTick();
      assert.ok(!texts().some((t) => /Принята оплата/.test(t)));

      // Еженедельное и «завтра срок» — в свой день и час, один раз
      const tz = process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent';
      await pool.query(
        `UPDATE telegram_links SET notify_weekly = TRUE, notify_hour = 0, last_weekly_on = NULL, last_due_on = NULL,
           weekly_dow = EXTRACT(ISODOW FROM (now() AT TIME ZONE $2))::int WHERE chat_id = $1`,
        [chat.id, tz],
      );
      await pool.query(`UPDATE debts SET due_date = ((now() AT TIME ZONE $2)::date + 1) WHERE customer_id = $1`, [cust.id, tz]);
      calls.length = 0;
      await telegramTick();
      assert.ok(texts().some((t) => /Напоминание о долге|Итоги месяца/.test(t)), texts().join('\n---\n'));
      assert.ok(texts().some((t) => /Завтра срок возврата/.test(t)), texts().join('\n---\n'));
      calls.length = 0;
      await telegramTick();
      assert.equal(texts().length, 0);

      // Клиент заблокировал бота — помечаем и больше не пишем
      blockChat = chat.id;
      await ok('POST', '/debts', { customerId: cust.id, amount: 1000, reason: 'Бар' }, admin);
      await telegramTick();
      assert.ok((await pool.query('SELECT blocked_at FROM telegram_links WHERE chat_id = $1', [chat.id])).rows[0].blocked_at);
      blockChat = null;

      // Отвязать
      await hook({ callback_query: { id: 'cb2', from, data: 'unlink:yes', message: { message_id: 8, chat } } });
      assert.equal((await pool.query('SELECT 1 FROM telegram_links WHERE chat_id = $1', [chat.id])).rowCount, 0);
    } finally {
      tgLib.setTelegramSender(null);
    }
  });
  test('безопасность новых разделов: чужой клуб, права, шаблоны в поиске, роли Supabase', async () => {
    const c2 = (await pool.query(`SELECT id FROM businesses WHERE id <> 1 ORDER BY id LIMIT 1`)).rows[0]?.id;
    assert.ok(c2, 'нужен второй клуб');
    const st2 = (await pool.query(`INSERT INTO stations (business_id, name, zone, hourly_rate, sort_order) VALUES ($1, 'Чужой стол', 'X', 1000, 1) RETURNING id`, [c2])).rows[0].id;
    const fl2 = (await pool.query(`INSERT INTO floors (business_id, name, width, height) VALUES ($1, 'Чужой этаж', 10, 10) RETURNING id`, [c2])).rows[0].id;
    const an2 = (await pool.query(`INSERT INTO announcements (business_id, text) VALUES ($1, 'Чужое объявление') RETURNING id`, [c2])).rows[0].id;

    // План зала: чужую точку не поставить; номер чужого этажа не переписывает его, а создаёт свой
    const before = await rpc(owner).club.plan.get();
    const floor = { key: String(fl2), name: 'Мой этаж', hint: '', w: 10, h: 10, rooms: [], items: [] };
    await assert.rejects(rpc(owner).club.plan.save({ floors: [floor], placements: [{ stationId: st2, floorKey: String(fl2), x: 1, y: 1, w: 2, h: 1, rot: 0 }] }), rpcFails(400));
    const saved = await rpc(owner).club.plan.save({ floors: [floor], placements: [] });
    assert.notEqual(saved.floors[0].id, fl2);
    const f2 = (await pool.query(`SELECT name, business_id FROM floors WHERE id = $1`, [fl2])).rows[0];
    assert.deepEqual([f2.name, f2.business_id], ['Чужой этаж', c2]);
    assert.equal((await pool.query(`SELECT floor_id FROM stations WHERE id = $1`, [st2])).rows[0].floor_id, null);
    await rpc(owner).club.plan.save({
      floors: before.floors.map((f) => ({ key: String(f.id), name: f.name, hint: f.hint, w: f.w, h: f.h, rooms: f.rooms, items: f.items })),
      placements: before.placements.map((p) => ({ stationId: p.stationId, floorKey: String(p.floorId), x: p.x, y: p.y, w: p.w, h: p.h, rot: p.rot })),
    });

    // Объявление чужого клуба не видно и не снимается
    assert.ok(!(await rpc().pult.announcements.list()).rows.some((a) => a.id === an2));
    await assert.rejects(rpc(owner).pult.announcements.remove({ id: an2 }), rpcFails(404));
    assert.equal((await pool.query(`SELECT deleted_at FROM announcements WHERE id = $1`, [an2])).rows[0].deleted_at, null);

    // «Только что»: долги клиентов (имя и сумма) — только тем, кто видит должников
    const me = await ok('GET', '/auth/me');
    assert.ok(!me.permissions.includes('debts.manage') && !me.permissions.includes('reports.view'), 'кассир без прав на долги');
    const opRows = (await ok('GET', '/reports/activity?limit=50')).rows;
    assert.ok(!opRows.some((r: any) => r.kind === 'debt' || r.kind === 'repay'), 'кассир не видит долги в ленте');

    // «%» и «_» в старых поисках — обычные символы, а не «всё подряд»
    assert.equal((await ok('GET', '/customers?q=%25', undefined, owner)).length, 0);
    assert.equal((await ok('GET', '/customers?q=_', undefined, owner)).length, 0);
    assert.equal((await rpc(owner).club.sessions.history({ q: '%%' })).rows.length, 0);
    assert.equal((await rpc(owner).audit.list({ q: '%' })).rows.length, 0);
    assert.equal((await ok('GET', '/debts/debtors?q=%25', undefined, owner)).rows.length, 0);
    // Очень длинный ввод обрезается и не ломает запрос
    assert.ok(Array.isArray(await ok('GET', `/customers?q=${'x'.repeat(5000)}`, undefined, owner)));

    // Записка и чек-лист: лишние поля и чужие типы отклоняются, а не попадают в базу
    await assert.rejects(rpc().shifts.close({ cashActual: 0, checklist: 'drop table' as never }), rpcFails(400, 'VALIDATION', 'checklist'));
    await assert.rejects(rpc().shifts.close({ cashActual: 0, handoverNote: { $ne: 1 } as never }), rpcFails(400, 'VALIDATION', 'handoverNote'));

    // Публичные роли Supabase (если есть) не имеют доступа к таблицам — вторая стена после RLS
    const pub = await pool.query(
      `SELECT r.rolname, c.relname FROM pg_roles r CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE r.rolname IN ('anon', 'authenticated') AND n.nspname = 'public' AND c.relkind = 'r'
         AND has_table_privilege(r.oid, c.oid, 'SELECT')`,
    );
    assert.deepEqual(pub.rows, []);
    // Триггерные функции — с фиксированным search_path
    const fns = await pool.query(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname IN ('debts_guard', 'payments_guard', 'customers_guard', 'debt_ledger_immutable') AND p.proconfig IS NULL`,
    );
    assert.deepEqual(fns.rows, []);
  });

  test('салон: услуги, мастера, запись и живая очередь, мастер со своего телефона, оплата и процент мастеру', async () => {
    // Включаем салон (вместе с тем, что уже было включено)
    const me = await ok('GET', '/auth/me', undefined, owner);
    await setModules([...new Set([...me.modules, 'salon', 'bar', 'shifts'])]);
    const biz = await ok('GET', '/settings/business', undefined, owner);
    await ok('PUT', '/settings/business', { ...biz, industry: 'salon' }, owner);
    assert.equal((await ok('GET', '/settings/business')).industry, 'salon');

    // Услуги ведёт администратор, кассир — нет
    const cut = await rpc(admin).salon.services.save({ name: 'Стрижка', price: 50000, durationMin: 30 });
    const beard = await rpc(admin).salon.services.save({ name: 'Борода', price: 30000, durationMin: 20, commissionPct: 50 });
    assert.equal((await asApi(rpc().salon.services.save({ name: 'X', price: 1, durationMin: 10 }))).status, 403);

    // Мастер — отдельная роль со своим входом и процентом
    const m = await ok('POST', '/users', { username: 'master1', password: 'master-pass-1', fullName: 'Азиз', role: 'master', commissionPct: 40 }, admin);
    const m2 = await ok('POST', '/users', { username: 'master2', password: 'master-pass-2', fullName: 'Бек', role: 'master', commissionPct: 30 }, admin);
    const loginAs = async (u: string, pw: string) =>
      (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: pw }) })).json()).token;
    const master = await loginAs('master1', 'master-pass-1');
    const masters = await rpc().salon.masters.day({});
    assert.ok(masters.some((x: any) => x.id === m.id && x.commissionPct === 40));

    // Смена нужна для оплаты
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });

    // Запись к мастеру на время; на то же время к нему же — нельзя, к другому мастеру — можно
    // (force: время «через 2 часа» ночью выпадает за часы салона — тест не должен зависеть от времени суток)
    const at = new Date(Date.now() + 2 * 3600_000);
    at.setSeconds(0, 0);
    const b1 = await rpc().salon.visits.create({ kind: 'booking', force: true, masterId: m.id, startsAt: at.toISOString(), serviceIds: [cut.id, beard.id], customer: { customerName: 'Тимур', phone: '+998901112233' } });
    assert.equal(b1.status, 'booked');
    assert.equal(new Date(b1.endsAt!).getTime() - new Date(b1.startsAt!).getTime(), 50 * 60_000, 'длительность — сумма услуг');
    assert.equal((await asApi(rpc().salon.visits.create({ kind: 'booking', force: true, masterId: m.id, startsAt: new Date(at.getTime() + 20 * 60_000).toISOString(), serviceIds: [cut.id] }))).data.code, 'BUSY');
    await rpc().salon.visits.create({ kind: 'booking', force: true, masterId: m2.id, startsAt: at.toISOString(), serviceIds: [cut.id] });

    // Живая очередь «к любому мастеру»: мастер видит её и берёт клиента себе
    const q = await rpc().salon.visits.create({ kind: 'queue', serviceIds: [cut.id], customer: { customerName: 'Без записи' } });
    assert.equal(q.status, 'waiting');
    const mine = await rpc(master).salon.visits.day({});
    assert.ok(mine.visits.some((v: any) => v.id === q.id), 'мастер видит общую очередь');
    assert.ok(mine.visits.every((v: any) => v.masterId === m.id || v.masterId === null), 'мастер не видит чужие записи');
    // Мастер не может записать к другому мастеру и не принимает оплату без права
    assert.equal((await asApi(rpc(master).salon.visits.create({ kind: 'booking', masterId: m2.id, startsAt: at.toISOString(), serviceIds: [] }))).status, 403);
    const started = await rpc(master).salon.visits.start({ id: q.id });
    assert.equal(started.status, 'in_service');
    assert.equal(started.masterId, m.id);
    // Второго клиента параллельно не взять
    assert.equal((await asApi(rpc(master).salon.visits.start({ id: b1.id }))).data.code, 'MASTER_BUSY');
    // Мастер добавил бороду и воск из товаров, закончил
    await rpc(master).salon.visits.update({ id: q.id, serviceIds: [cut.id, beard.id] });
    const prod = (await ok('GET', '/products', undefined, admin)).find((p: any) => p.isActive && p.trackStock && p.stockQty > 0)
      ?? (await ok('POST', '/products', { name: 'Воск', price: 20000, trackStock: true, stockQty: 5 }, admin));
    const prodId = prod.id;
    if (!prod.stockQty) await ok('POST', `/products/${prodId}/stock`, { kind: 'in', qty: 5 });
    const prodPrice = (await ok('GET', '/products', undefined, admin)).find((p: any) => p.id === prodId).price;
    await ok('POST', '/sales', { items: [{ productId: prodId, qty: 1 }], visitId: q.id }, master);
    assert.equal((await asApi(rpc(master).salon.visits.close({ id: q.id, payRest: 'cash' }))).status, 403, 'деньги принимает кассир');
    const fin = await rpc(master).salon.visits.finish({ id: q.id });
    assert.equal(fin.status, 'finished');

    // Смену не сдать, пока клиент не рассчитан
    await assert.rejects(rpc().shifts.close({ cashActual: 0 }), rpcFails(409, 'ACTIVE_VISITS'));

    // Кассир принимает оплату: услуги 80 000 + товар; мастеру 40% со стрижки и 50% с бороды
    const paid = await rpc().salon.visits.close({ id: q.id, payRest: 'cash' });
    assert.equal(paid.status, 'done');
    assert.equal(paid.servicesAmount, 80000);
    assert.equal(paid.productsAmount, prodPrice);
    assert.equal(paid.totalDue, 80000 + prodPrice);
    assert.equal(paid.commissionAmount, 20000 + 15000);
    const pay = await pool.query(`SELECT SUM(amount)::int AS s FROM payments WHERE ref_type = 'visit' AND ref_id = $1 AND source = 'visit'`, [q.id]);
    assert.equal(pay.rows[0].s, 80000 + prodPrice);
    assert.equal((await asApi(rpc().salon.visits.close({ id: q.id, payRest: 'cash' }))).data.code, 'NOT_ACTIVE', 'дважды не оплатить');

    // Заработок: мастер видит только себя, владелец — всех
    const myEarn = await rpc(master).salon.earnings({});
    assert.equal(myEarn.length, 1);
    assert.equal(myEarn[0].commission, 35000);
    assert.ok((await rpc(owner).salon.earnings({})).some((r: any) => r.masterId === m.id));

    // Выручка смены считает услуги салона и деньги в кассе
    const shift = (await rpc().shifts.current()).shift!;
    assert.ok(shift.servicesRevenue >= 80000);
    assert.ok(shift.cash.services >= 80000 + prodPrice);

    // Запись отменяется, «не пришёл» — отдельно
    assert.equal((await rpc().salon.visits.cancel({ id: b1.id, noShow: true })).status, 'no_show');

    // Выключили салон — его разделы закрыты
    await setModules(me.modules);
    assert.equal((await asApi(rpc().salon.visits.day({}))).data.code, 'MODULE_OFF');
    await ok('PUT', '/settings/business', { ...biz }, owner);
  });

  test('несколько бизнесов в одном аккаунте: новый бизнес, переключение, сводка, общий пароль, подключение входа', async () => {
    const login = async (username: string, password: string) => {
      const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      return { status: r.status, data: (await r.json()) as any };
    };
    const root = (await login('root', 'root-password-1')).data.token;
    const reg = async (name: string, ownerUsername: string, password: string) => {
      const c = await ok('POST', '/platform/businesses', { name, ownerUsername, ownerFullName: 'Ислом' }, root);
      const first = (await login(ownerUsername, c.owner.tempPassword)).data.token;
      await ok('POST', '/auth/change-password', { currentPassword: c.owner.tempPassword, newPassword: password }, first);
      return c.id as number;
    };
    const businessA = await reg('Бильярд Ислома', 'multi', 'multi-pass-1');
    const a = (await login('multi', 'multi-pass-1')).data;
    assert.equal(a.user.businessId, businessA);
    assert.equal(a.user.businesses.length, 1);

    // Новый бизнес добавляет владелец — и сразу в него переходит
    assert.equal((await api('POST', '/account/businesses', { name: 'X', industry: 'salon' })).status, 403, 'кассир не добавляет');
    assert.equal((await api('POST', '/account/businesses', { name: 'X', industry: 'bakery' }, a.token)).data.field, 'industry');
    const b = await ok('POST', '/account/businesses', { name: 'Салон Ислома', industry: 'salon' }, a.token);
    const businessB = b.user.businessId;
    assert.notEqual(businessB, businessA);
    assert.equal(b.user.industry, 'salon');
    assert.equal(b.user.role, 'owner');
    assert.equal(b.user.onboardingDone, false);
    assert.equal(b.user.username, 'multi');
    assert.deepEqual(b.user.businesses.map((x: any) => x.businessId), [businessA, businessB]);
    // Бизнесы не видят друг друга: в новом — ни клиентов, ни сотрудников первого
    await ok('POST', '/settings/onboarding', { name: 'Салон Ислома', modules: ['salon', 'shifts', 'debts'] }, b.token);
    assert.equal((await ok('GET', '/customers', undefined, b.token)).length, 0);
    const staffB = await ok('GET', '/users', undefined, b.token);
    assert.equal(staffB.users.length, 1);
    assert.equal(staffB.users[0].sharedLogin, true);
    // Лента «Только что» у бизнеса без бара и столов: первой в ней идёт часть салона — типы колонок не спорят
    assert.ok(Array.isArray((await ok('GET', '/reports/activity?limit=12', undefined, b.token)).rows));

    // Следующий вход открывает последний бизнес; переключение — только в свои бизнесы
    const again = (await login('multi', 'multi-pass-1')).data;
    assert.equal(again.user.businessId, businessB);
    const back = await ok('POST', '/auth/switch', { businessId: businessA }, again.token);
    assert.equal(back.user.businessId, businessA);
    assert.equal(back.user.industry, 'game_club');
    assert.equal((await api('POST', '/auth/switch', { businessId: 1 }, back.token)).data.code, 'NOT_MEMBER');
    assert.equal((await login('multi', 'multi-pass-1')).data.user.businessId, businessA);

    // Сводка «Все мои бизнесы»: каждый бизнес отдельно и итог
    const ov = await ok('GET', '/account/overview', undefined, back.token);
    assert.equal(ov.businesses.length, 2);
    assert.ok(ov.businesses.find((x: any) => x.businessId === businessA).current);
    assert.equal(typeof ov.businesses[1].numbers.revenue, 'number');
    assert.equal(ov.businesses[1].debts, 0);
    assert.equal(ov.total.numbers.revenue, ov.businesses[0].numbers.revenue + ov.businesses[1].numbers.revenue);
    assert.equal((await api('GET', '/account/overview', undefined, root)).status, 403);

    // Пароль общий: сменили из второго бизнеса — новым паролем входим везде
    await ok('POST', '/auth/change-password', { currentPassword: 'multi-pass-1', newPassword: 'multi-pass-2' }, b.token);
    assert.equal((await login('multi', 'multi-pass-1')).status, 401);
    const c = (await login('multi', 'multi-pass-2')).data;
    // Сотрудник со входом из другого бизнеса: пароль ему здесь не сбросить
    const memberB = staffB.users[0].id;
    assert.equal((await api('POST', `/users/${memberB}/password`, { newPassword: 'zzzzzzzz' }, owner)).status, 404, 'чужой бизнес не виден');

    // Подключить второй вход: раньше на третий бизнес был свой логин
    const businessC = await reg('Филиал', 'multi2', 'multi2-pass');
    assert.equal((await api('POST', '/account/link', { username: 'multi2', password: 'wrong' }, c.token)).data.code, 'BAD_CREDENTIALS');
    assert.equal((await api('POST', '/account/link', { username: 'multi', password: 'multi-pass-2' }, c.token)).data.code, 'SAME_ACCOUNT');
    const linked = await ok('POST', '/account/link', { username: 'multi2', password: 'multi2-pass' }, c.token);
    assert.equal(linked.linked, 1);
    assert.deepEqual(linked.businesses.map((x: any) => x.businessId).sort(), [businessA, businessB, businessC].sort());
    assert.equal((await login('multi2', 'multi2-pass')).status, 401, 'старый вход больше не работает');
    const d = (await login('multi', 'multi-pass-2')).data;
    const inC = await ok('POST', '/auth/switch', { businessId: businessC }, d.token);
    assert.equal(inC.user.businessName, 'Филиал');
    assert.equal(inC.user.username, 'multi');

    // Безопасность паролей: свой пароль — только с текущим; чужой общий вход не сбросить
    const me = (await ok('GET', '/auth/me', undefined, owner)).id;
    assert.equal((await api('POST', `/users/${me}/password`, { newPassword: 'takeover-1' }, owner)).data.code, 'OWN_PASSWORD', 'украденной сессией свой пароль не сменить');
    // Администратор этого клуба подключил вход своего собственного бизнеса — владелец клуба больше не сбрасывает ему пароль
    const sp = await ok('POST', '/users', { username: 'spanx', password: 'spanx-pass-1', fullName: 'Администратор со своим бизнесом', role: 'admin' }, owner);
    await reg('Свой бизнес администратора', 'spanown', 'spanown-pass');
    const spanTok = (await login('spanx', 'spanx-pass-1')).data.token;
    await ok('POST', '/account/link', { username: 'spanown', password: 'spanown-pass' }, spanTok);
    assert.equal((await api('POST', `/users/${sp.id}/password`, { newPassword: 'takeover-2' }, owner)).data.code, 'SHARED_LOGIN', 'чужой бизнес администратора не забрать сбросом пароля');
    assert.equal((await ok('GET', '/users', undefined, owner)).users.find((x: any) => x.id === sp.id).sharedLogin, true);
    assert.equal((await login('spanx', 'spanx-pass-1')).status, 200);
    // Общий вход нельзя сделать кассиром — для этого отдельный логин
    assert.equal((await api('PUT', `/users/${sp.id}`, { fullName: 'Администратор со своим бизнесом', role: 'operator', discountLimitPct: 0, writeoffLimit: 0 }, owner)).data.code, 'SHARED_LOGIN');

    // Переключение бизнесов — только у владельца и администратора
    await ok('POST', '/users', { username: 'solo1', password: 'solo1-pass-1', fullName: 'Кассир', role: 'operator' }, owner);
    const soloTok = (await login('solo1', 'solo1-pass-1')).data.token;
    assert.equal((await api('POST', '/account/link', { username: 'spanown', password: 'spanown-pass' }, soloTok)).status, 403, 'кассир вход не подключает');
    assert.equal((await api('POST', '/auth/switch', { businessId: businessA }, soloTok)).status, 403, 'кассир бизнесы не переключает');
    assert.equal((await ok('GET', '/auth/me', undefined, soloTok)).businesses.length, 1);
    // Вход сотрудника к себе не подключить: у сотрудника в каждом бизнесе отдельный логин
    const inA = await ok('POST', '/auth/switch', { businessId: businessA }, d.token);
    assert.equal((await api('POST', '/account/link', { username: 'solo1', password: 'solo1-pass-1' }, inA.token)).data.code, 'NOT_MANAGER');

    // Владелец добавляет администратора из своего другого бизнеса — без пароля
    await ok('POST', '/users', { username: 'adma', password: 'adma-pass-12', fullName: 'Управляющий', role: 'admin' }, inA.token);
    const inB = await ok('POST', '/auth/switch', { businessId: businessB }, inA.token);
    const cand = await ok('GET', '/users/attachable-admins', undefined, inB.token);
    const adma = cand.find((x: any) => x.username === 'adma');
    assert.ok(adma, 'администратор бизнеса А виден в списке');
    assert.equal((await api('POST', '/users/attach-admin', { accountId: adma.accountId }, soloTok)).status, 403);
    await ok('POST', '/users/attach-admin', { accountId: adma.accountId }, inB.token);
    assert.equal((await api('POST', '/users/attach-admin', { accountId: adma.accountId }, inB.token)).data.code, 'DUPLICATE');
    const admaLogin = (await login('adma', 'adma-pass-12')).data;
    assert.deepEqual(admaLogin.user.businesses.map((x: any) => x.businessId).sort(), [businessA, businessB].sort());
    const admaB = await ok('POST', '/auth/switch', { businessId: businessB }, admaLogin.token);
    assert.equal(admaB.user.role, 'admin');
    assert.equal(admaB.user.businessId, businessB);

    // Смена пароля выкидывает другие устройства: refresh-cookie другого устройства больше не работает
    const dev1 = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'spanx', password: 'spanx-pass-1' }) });
    const cookie1 = (dev1.headers.get('set-cookie') ?? '').split(';')[0];
    assert.ok(cookie1.includes('='), 'refresh-cookie выдана');
    const dev2 = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'spanx', password: 'spanx-pass-1' }) });
    await ok('POST', '/auth/change-password', { currentPassword: 'spanx-pass-1', newPassword: 'spanx-pass-2' }, ((await dev2.json()) as any).token);
    assert.equal((await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: cookie1 } })).status, 401, 'сессия другого устройства закрыта');
    assert.equal((await api('GET', '/auth/me', undefined, ((await dev1.json()) as any).token)).status, 401, 'access-токен другого устройства тоже погашен');
  });

  test('повтор украденного refresh гасит все сессии аккаунта, гонка вкладок — нет', async () => {
    const cookiePair = (res: Response) => {
      const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') ?? ''];
      const line = list.find((c) => c.startsWith('gc_refresh=')) ?? '';
      return line.split(';')[0];
    };
    const loginDev = async () => {
      const res = await fetch(base + '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'reuse1', password: 'reuse-pass-1' }),
      });
      const data = (await res.json()) as { token: string };
      assert.equal(res.status, 200);
      return { cookie: cookiePair(res), token: data.token };
    };
    await ok('POST', '/users', { username: 'reuse1', password: 'reuse-pass-1', fullName: 'Проверка сессии', role: 'operator' }, owner);

    process.env.REFRESH_REUSE_GRACE_MS = '0';
    const dev1 = await loginDev();
    const dev2 = await loginDev();
    const rotated = await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: dev1.cookie } });
    assert.equal(rotated.status, 200);
    const cookie1b = cookiePair(rotated);
    const token1b = ((await rotated.json()) as { token: string }).token;
    const stolen = await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: dev1.cookie } });
    assert.equal(stolen.status, 401);
    assert.equal(((await stolen.json()) as { code: string }).code, 'SESSION_REUSE');
    assert.equal((await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: cookie1b } })).status, 401, 'новая сессия того же устройства погашена');
    assert.equal((await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: dev2.cookie } })).status, 401, 'второе устройство погашено');
    assert.equal((await api('GET', '/auth/me', undefined, dev1.token)).status, 401);
    assert.equal((await api('GET', '/auth/me', undefined, token1b)).status, 401);
    assert.equal((await api('GET', '/auth/me', undefined, dev2.token)).status, 401);

    process.env.REFRESH_REUSE_GRACE_MS = '60000';
    const dev3 = await loginDev();
    const rot = await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: dev3.cookie } });
    assert.equal(rot.status, 200);
    const cookie3b = cookiePair(rot);
    const race = await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: dev3.cookie } });
    assert.equal(race.status, 401);
    assert.equal(((await race.json()) as { code: string }).code, 'REFRESH_RACE');
    assert.equal((await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: cookie3b } })).status, 200, 'гонка двух вкладок не гасит новую сессию');
    delete process.env.REFRESH_REUSE_GRACE_MS;
  });

  test('салон: график мастеров, свободное время, запись через Telegram, напоминание и отмена', async () => {
    const tgLib = await import('./core/telegram/index.js');
    const { telegramTick } = await import('./core/telegram/index.js');
    const me = await ok('GET', '/auth/me', undefined, owner);
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'salon', 'telegram', 'shifts'])]);
    const calls: Array<{ method: string; body: any }> = [];
    tgLib.setTelegramSender(async (method, body) => {
      calls.push({ method, body });
      return { ok: true, result: {} };
    });
    const hook = (u: object) =>
      fetch(base + '/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': tgLib.webhookSecret() }, body: JSON.stringify({ update_id: 1, ...u }) });
    const chat = { id: 6661, type: 'private' };
    const from = { id: 6661, first_name: 'Мадина' };
    const msg = (extra: object) => hook({ message: { message_id: 1, chat, from, ...extra } });
    const press = (data: string) => hook({ callback_query: { id: 'cb', from, data, message: { message_id: 50, chat } } });
    /** Кнопки последнего экрана записи (сообщение или его правка) */
    const lastButtons = (): Array<{ text: string; callback_data: string }> => {
      const c = [...calls].reverse().find((x) => x.body.reply_markup?.inline_keyboard);
      return (c?.body.reply_markup.inline_keyboard ?? []).flat();
    };
    const lastText = () => String([...calls].reverse().find((x) => x.method !== 'answerCallbackQuery' && x.body.text)?.body.text ?? '');

    try {
      const svc = await rpc(admin).salon.services.save({ name: 'Маникюр', price: 80000, durationMin: 60 });
      const m = await ok('POST', '/users', { username: 'nail1', password: 'nail-pass-1', fullName: 'Лола', role: 'master', commissionPct: 30 }, admin);
      const today = (await ok('GET', '/settings/business', undefined, owner)).timezone ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date()) : '';
      const addD = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
      const tomorrow = addD(today, 1);
      const dowOf = (d: string) => { const x = new Date(`${d}T12:00:00Z`).getUTCDay(); return x === 0 ? 7 : x; };
      const offDay = addD(today, 2);

      // Без графика мастер работает в часы салона
      let sch = await rpc(admin).salon.masters.schedules();
      assert.equal(sch.masters.find((x: any) => x.id === m.id)!.custom, false);
      // График: каждый день 09:00–18:00, кроме одного дня недели — выходной. Кассир график не меняет
      const week = [1, 2, 3, 4, 5, 6, 7].map((dow) => (dow === dowOf(offDay) ? { dow, from: null, to: null } : { dow, from: '09:00', to: '18:00' }));
      assert.equal((await asApi(rpc().salon.masters.saveSchedule({ userId: m.id, custom: true, week }))).status, 403);
      assert.equal((await asApi(rpc(admin).salon.masters.saveSchedule({ userId: m.id, custom: true, week: [{ dow: 1, from: '18:00', to: '09:00' }] }))).data.field, 'week');
      await rpc(admin).salon.masters.saveSchedule({ userId: m.id, custom: true, week });
      sch = await rpc(admin).salon.masters.schedules();
      assert.equal(sch.masters.find((x: any) => x.id === m.id)!.week.length, 7);

      // Свободное время: по графику, шаг 15 минут, последняя запись успевает до 18:00
      const slots = await rpc(admin).salon.masters.slots({ date: tomorrow, masterId: m.id, serviceIds: String(svc.id).split(',').map(Number) });
      assert.equal(slots.slots[0].time, '09:00');
      assert.equal(slots.slots.at(-1)?.time, '17:00');
      assert.equal((await rpc(admin).salon.masters.slots({ date: offDay, masterId: m.id, serviceIds: String(svc.id).split(',').map(Number) })).slots.length, 0, 'выходной по графику');
      const mastersOff = await rpc(admin).salon.masters.day({ date: offDay });
      assert.equal(mastersOff.find((x: any) => x.id === m.id)!.hours, null);

      // Запись вне графика — только с подтверждением
      const lateAt = new Date(`${tomorrow}T19:00:00+05:00`).toISOString();
      const late = await asApi(rpc(admin).salon.visits.create({ kind: 'booking', masterId: m.id, startsAt: lateAt, serviceIds: [svc.id] }));
      assert.equal(late.data.code, 'OUTSIDE_SCHEDULE');
      const forced = await rpc(admin).salon.visits.create({ kind: 'booking', masterId: m.id, startsAt: lateAt, serviceIds: [svc.id], force: true });
      await rpc(admin).salon.visits.cancel({ id: forced.id });
      // Занятое время пропадает из свободного
      const at10 = await rpc(admin).salon.visits.create({ kind: 'booking', masterId: m.id, startsAt: new Date(`${tomorrow}T10:00:00+05:00`).toISOString(), serviceIds: [svc.id] });
      const busySlots = (await rpc(admin).salon.masters.slots({ date: tomorrow, masterId: m.id, serviceIds: String(svc.id).split(',').map(Number) })).slots.map((x: any) => x.time);
      assert.ok(!busySlots.includes('10:00') && !busySlots.includes('09:15') && busySlots.includes('09:00') && busySlots.includes('11:00'));
      await rpc(admin).salon.visits.cancel({ id: at10.id });

      // Выходной на дату: в этот день мастер не принимает; на записи в этот день — предупреждение
      const off = await rpc(admin).salon.masters.addDayOff({ userId: m.id, day: tomorrow, note: 'Больничный' });
      assert.equal(off.days, 1);
      assert.equal((await rpc(admin).salon.masters.slots({ date: tomorrow, masterId: m.id, serviceIds: String(svc.id).split(',').map(Number) })).slots.length, 0);
      const offId = (await rpc(admin).salon.masters.schedules()).masters.find((x: any) => x.id === m.id)!.dayOffs[0].id;
      await rpc(admin).salon.masters.removeDayOff({ id: offId });
      assert.ok((await rpc(admin).salon.masters.slots({ date: tomorrow, masterId: m.id, serviceIds: String(svc.id).split(',').map(Number) })).slots.length > 10);

      // Запись через бота выключена — ссылка не открывает запись
      await msg({ text: '/start s1' });
      assert.doesNotMatch(lastText(), /записаться в/);
      // Владелец включает запись через Telegram и напоминание за 2 часа
      assert.equal((await asApi(rpc().salon.settings.save({ onlineBooking: true, remindMin: 120, daysAhead: 14 }))).status, 403);
      const st = await rpc(owner).salon.settings.save({ onlineBooking: true, remindMin: 120, daysAhead: 14 });
      assert.equal(st.onlineBooking, true);

      // Клиент по ссылке салона: номер → сразу выбор услуги
      calls.length = 0;
      await msg({ text: '/start s1' });
      assert.match(lastText(), /записаться в/);
      await msg({ contact: { phone_number: '+998901112233', user_id: from.id, first_name: 'Мадина' } });
      assert.ok(lastButtons().some((b) => b.callback_data === `bs:1:${svc.id}`), 'экран услуг');
      await press(`bs:1:${svc.id}`);
      assert.ok(lastButtons().some((b) => b.callback_data === `bm:1:${svc.id}:${m.id}`), 'экран мастеров');
      await press(`bm:1:${svc.id}:${m.id}`);
      // Завтра — полный рабочий день; «сегодня» к вечеру может не вместить четыре записи
      const dayBtn = lastButtons().find((b) => b.callback_data.startsWith('bd:') && b.callback_data.endsWith(`:${tomorrow.replace(/-/g, '')}`));
      assert.ok(dayBtn, 'есть свободный день');
      await press(dayBtn!.callback_data);
      const timeBtn = lastButtons().find((b) => b.callback_data.startsWith('bt:'));
      await press(timeBtn!.callback_data);
      assert.match(lastText(), /Проверьте запись/);
      assert.match(lastText(), /Маникюр/);
      await press(lastButtons().find((b) => b.callback_data.startsWith('bc:'))!.callback_data);
      assert.match(lastText(), /Вы записаны/);
      const v = (await pool.query(`SELECT v.*, c.phone FROM visits v JOIN customers c ON c.id = v.customer_id WHERE v.tg_chat_id = $1`, [chat.id])).rows[0];
      assert.equal(v.source, 'telegram');
      assert.equal(v.status, 'booked');
      assert.equal(v.master_id, m.id);
      assert.equal(v.phone, '+998901112233');
      // То же время второй раз не занять
      await press(lastButtons().length ? `bc:${timeBtn!.callback_data.slice(3)}` : '');
      assert.match(lastText(), /уже заняли/);
      // Один чат не забивает всё расписание: не больше 3 записей впереди
      for (let i = 0; i < 3; i++) {
        await press(dayBtn!.callback_data);
        const times = lastButtons().filter((b) => b.callback_data.startsWith('bt:'));
        await press(times[times.length - 1].callback_data);
        await press(lastButtons().find((b) => b.callback_data.startsWith('bc:'))!.callback_data);
      }
      assert.match(lastText(), /уже 3 записи впереди/);
      assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM visits WHERE tg_chat_id = $1 AND status = 'booked'`, [chat.id])).rows[0].n, 3);
      await pool.query(`UPDATE visits SET status = 'cancelled' WHERE tg_chat_id = $1 AND id <> $2`, [chat.id, v.id]);
      // Запись видна салону, с пометкой «из Telegram»
      const board = await rpc(admin).salon.visits.day({ date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(v.starts_at)) });
      assert.equal(board.visits.find((x) => x.id === v.id)?.source, 'telegram');
      // и в ленте «Только что» на пульте
      const feed = await ok('GET', '/reports/activity?limit=50', undefined, admin);
      assert.ok(feed.rows.some((r: any) => r.kind === 'visit_online' && r.by === 'Telegram'));

      // «Мои записи» и отмена клиентом
      await msg({ text: '📅 Мои записи' });
      assert.match(lastText(), /Маникюр/);
      await press(`bx:1:${v.id}`);
      assert.match(lastText(), /Отменить запись/);
      await press(`bxy:1:${v.id}`);
      assert.equal((await pool.query('SELECT status FROM visits WHERE id = $1', [v.id])).rows[0].status, 'cancelled');
      // Чужую запись не отменить
      const other = await rpc(admin).salon.visits.create({ kind: 'booking', masterId: m.id, startsAt: new Date(`${addD(today, 3)}T12:00:00+05:00`).toISOString(), serviceIds: [svc.id], force: true, customer: { customerName: 'Другой', phone: '+998905556677' } });
      await press(`bxy:1:${other.id}`);
      assert.equal((await pool.query('SELECT status FROM visits WHERE id = $1', [other.id])).rows[0].status, 'booked');

      // Напоминание: запись кассиром на клиента с этим номером, через час. Записали давно — напоминаем один раз
      const soon = await rpc(admin).salon.visits.create({
        kind: 'booking', masterId: m.id, startsAt: new Date(Date.now() + 60 * 60_000).toISOString(), serviceIds: [svc.id], force: true,
        customer: { phone: '+998901112233' },
      });
      await pool.query(`UPDATE visits SET created_at = now() - interval '1 day' WHERE id = $1`, [soon.id]);
      calls.length = 0;
      await telegramTick();
      const remind = calls.find((c) => c.method === 'sendMessage' && /Напоминаем о записи/.test(c.body.text));
      assert.ok(remind, 'напоминание отправлено');
      assert.equal(String(remind!.body.chat_id), String(chat.id));
      assert.deepEqual(remind!.body.reply_markup.inline_keyboard[0].map((b: any) => b.callback_data), [`rc:1:${soon.id}`, `bx:1:${soon.id}`]);
      calls.length = 0;
      await telegramTick();
      assert.ok(!calls.some((c) => /Напоминаем о записи/.test(String(c.body.text))), 'без повтора');
      await press(`rc:1:${soon.id}`);
      assert.ok((await pool.query('SELECT client_confirmed_at FROM visits WHERE id = $1', [soon.id])).rows[0].client_confirmed_at);
      assert.equal((await rpc(admin).salon.visits.get({ id: soon.id })).clientConfirmed, true);
      // Записались только что (внутри окна напоминания) — не напоминаем
      const otherMaster = (await rpc(admin).salon.masters.day({})).find((x: any) => x.id !== m.id)!.id;
      const fresh = await rpc(admin).salon.visits.create({
        kind: 'booking', masterId: otherMaster, startsAt: new Date(Date.now() + 90 * 60_000).toISOString(), serviceIds: [svc.id], force: true,
        customer: { phone: '+998901112233' },
      });
      calls.length = 0;
      await telegramTick();
      assert.ok(!calls.some((c) => /Напоминаем о записи/.test(String(c.body.text))));
      // Салон отменил запись — клиенту приходит сообщение
      calls.length = 0;
      await rpc(admin).salon.visits.cancel({ id: fresh.id });
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(calls.some((c) => /отменена салоном/.test(String(c.body.text))));
      await rpc(admin).salon.visits.cancel({ id: soon.id });
      await rpc(admin).salon.visits.cancel({ id: other.id });
    } finally {
      tgLib.setTelegramSender(null);
      await rpc(owner).salon.settings.save({ onlineBooking: false, remindMin: 120, daysAhead: 14 });
      await setModules(oldModules);
    }
  });

  test('магазин: отрасль, штрихкод уникален, приход от поставщика с оплатой из кассы', async () => {
    const biz = await ok('GET', '/settings/business', undefined, owner);
    await ok('PUT', '/settings/business', { ...biz, industry: 'shop' }, owner);
    assert.equal((await ok('GET', '/auth/me', undefined, owner)).industry, 'shop');
    try {
      const me = await ok('GET', '/auth/me', undefined, owner);
      await setModules([...new Set([...me.modules, 'bar', 'expenses', 'shifts'])]);
      // Штрихкод: второй продаваемый товар с тем же кодом не создать
      const a = await ok('POST', '/products', { name: 'Кола 1л', price: 12000, costPrice: 8000, barcode: '4780001112223', trackStock: true, stockQty: 5 }, owner);
      const dup = await api('POST', '/products', { name: 'Кола копия', price: 12000, barcode: '4780001112223' }, owner);
      assert.equal(dup.status, 409);
      assert.equal(dup.data.field, 'barcode');
      assert.match(dup.data.error, /Кола 1л/);
      const b = await ok('POST', '/products', { name: 'Сахар 1кг', price: 15000, costPrice: 11000, unit: 'kg', trackStock: true, stockQty: 0 }, owner);
      assert.equal((await api('PUT', `/products/${b.id}`, { name: 'Сахар 1кг', price: 15000, barcode: '4780001112223' }, owner)).data.field, 'barcode');
      // Скрытый товар код не держит
      const hidden = await ok('POST', '/products', { name: 'Старый', price: 1000, barcode: '999000111', isActive: false }, owner);
      await ok('POST', '/products', { name: 'Новый', price: 1000, barcode: '999000111' }, owner);
      void hidden;

      // Приход документом: остатки растут, закупочная цена обновляется
      const before = (await ok('GET', '/products', undefined, owner)).find((p: any) => p.id === a.id);
      const r = await ok('POST', '/products/receipts', {
        supplier: 'ООО Напитки', items: [{ productId: a.id, qty: 24, unitCost: 8500 }, { productId: b.id, qty: 10, unitCost: 11500 }],
      });
      assert.equal(r.total, 24 * 8500 + 10 * 11500);
      const after = await ok('GET', '/products', undefined, owner);
      const pa = after.find((p: any) => p.id === a.id);
      assert.equal(pa.stockQty + (pa.warehouseQty ?? 0) - before.stockQty - (before.warehouseQty ?? 0), 24);
      assert.equal(pa.costPrice, 8500);
      assert.equal(after.find((p: any) => p.id === b.id).costPrice, 11500);
      // Оплата поставщику: кассиру без права на расходы — нельзя
      const noRight = await api('POST', '/products/receipts', { items: [{ productId: a.id, qty: 1, unitCost: 8500 }], paidMethod: 'cash' });
      assert.equal(noRight.status, 403);
      // Повтор товара в одном приходе — ошибка
      assert.equal((await api('POST', '/products/receipts', { items: [{ productId: a.id, qty: 1, unitCost: 1 }, { productId: a.id, qty: 2, unitCost: 1 }] }, admin)).data.field, 'items');
      // Оплата из кассы — расход «Закупка» в открытой смене
      const shift = (await rpc().shifts.current()).shift;
      const paid = await api('POST', '/products/receipts', { supplier: 'Рынок', items: [{ productId: b.id, qty: 5, unitCost: 11000 }], paidMethod: 'cash' }, admin);
      if (shift) {
        assert.equal(paid.status, 201);
        const exp = (await pool.query('SELECT amount, category, payment_method, shift_id FROM expenses WHERE id = $1', [paid.data.expenseId])).rows[0];
        assert.deepEqual([Number(exp.amount), exp.category, exp.payment_method, exp.shift_id], [55000, 'purchase', 'cash', shift.id]);
      } else {
        assert.equal(paid.data.code, 'NO_SHIFT');
      }
      const list = await ok('GET', '/products/receipts');
      assert.ok(list.some((x: any) => x.supplier === 'ООО Напитки' && x.items.length === 2 && x.itemsCount === 2));
      // Владелец за кассой не работает: старый переключатель «сам за кассой» больше ничего не включает
      assert.equal((await ok('GET', '/auth/me', undefined, owner)).permissions.includes('bar.sell'), false);
      await ok('PUT', '/settings/business', { ...biz, industry: 'shop', ownerWorks: true }, owner);
      const ownerNow = await ok('GET', '/auth/me', undefined, owner);
      assert.ok(!ownerNow.permissions.includes('bar.sell') && !ownerNow.permissions.includes('shift.open'));
      const sale = await api('POST', '/sales', { items: [{ productId: a.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 12000 }] } }, owner);
      assert.equal(sale.status, 403, 'владелец не продаёт');
    } finally {
      await ok('PUT', '/settings/business', { ...biz, ownerWorks: false }, owner);
    }
    assert.equal((await ok('GET', '/auth/me', undefined, owner)).permissions.includes('bar.sell'), false);
  });

  test('магазин: продажа на вес — цена за кг, остаток в граммах, себестоимость, приход и перевод на вес', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    // Яблоки на вес: 24 000 сум/кг, закупка 16 000/кг, на остатке 5 кг (в граммах)
    const ap = await ok('POST', '/products', { name: 'Яблоки', price: 24000, costPrice: 16000, byWeight: true, unit: 'pcs', trackStock: true, stockQty: 5000, lowStockThreshold: 1000 }, owner);
    let p = (await ok('GET', '/products', undefined, owner)).find((x: any) => x.id === ap.id);
    assert.equal(p.byWeight, true);
    assert.equal(p.unit, 'kg', 'на вес — всегда килограммы');
    const loc = p.stockQty + (p.warehouseQty ?? 0);
    assert.equal(loc, 5000);
    if (p.warehouseQty) await ok('POST', `/products/${ap.id}/stock`, { kind: 'to_bar', qty: 5000 }, owner);

    // 0,450 кг × 24 000 = 10 800 сум; остаток −450 г
    const before = await ok('GET', '/reports?period=today', undefined, owner);
    const sale = await ok('POST', '/sales', { items: [{ productId: ap.id, qty: 450 }], settlement: { payments: [{ method: 'cash', amount: 10800 }] } });
    assert.equal(Number(sale.total ?? sale.sale?.total ?? 10800), 10800);
    const row = (await pool.query('SELECT amount, qty, qty_unit, unit_price FROM sale_items WHERE product_id = $1', [ap.id])).rows[0];
    assert.deepEqual([Number(row.amount), row.qty, row.qty_unit, row.unit_price], [10800, 450, 1000, 24000]);
    p = (await ok('GET', '/products', undefined, owner)).find((x: any) => x.id === ap.id);
    assert.equal(p.stockQty, 4550);
    // Себестоимость: 0,45 × 16 000 = 7 200 (а не 450 × 16 000)
    const after = await ok('GET', '/reports?period=today', undefined, owner);
    assert.equal(after.directions.cogs - before.directions.cogs, 7200);
    // Больше, чем есть, не продать; сообщение — в килограммах
    const over = await api('POST', '/sales', { items: [{ productId: ap.id, qty: 5000 }], settlement: { payments: [{ method: 'cash', amount: 120000 }] } });
    assert.equal(over.data.code, 'OUT_OF_STOCK');
    assert.match(over.data.error, /4,55 кг/);
    // Штучный товар — не больше 99 за раз, даже если схема пропускает граммы
    const piece = await ok('POST', '/products', { name: 'Жвачка', price: 1000, trackStock: false }, owner);
    assert.equal((await api('POST', '/sales', { items: [{ productId: piece.id, qty: 150 }], settlement: { payments: [{ method: 'cash', amount: 150000 }] } })).status, 400);

    // Приход 2,5 кг по 15 000/кг = 37 500 сум
    const rec = await ok('POST', '/products/receipts', { items: [{ productId: ap.id, qty: 2500, unitCost: 15000 }] });
    assert.equal(rec.total, 37500);

    // Обратно в штуки: граммы → килограммы (с округлением), и снова на вес
    await ok('PUT', `/products/${ap.id}`, { name: 'Яблоки', price: 24000, costPrice: 15000, byWeight: false, unit: 'kg', trackStock: true, lowStockThreshold: 1 }, owner);
    p = (await ok('GET', '/products', undefined, owner)).find((x: any) => x.id === ap.id);
    assert.equal(p.stockQty + (p.warehouseQty ?? 0), 7, '7 050 г → 7 кг');
    await ok('PUT', `/products/${ap.id}`, { name: 'Яблоки', price: 24000, costPrice: 15000, byWeight: true, trackStock: true, lowStockThreshold: 1000 }, owner);
    p = (await ok('GET', '/products', undefined, owner)).find((x: any) => x.id === ap.id);
    assert.equal(p.stockQty + (p.warehouseQty ?? 0), 7000);
  });

  test('магазин: возврат товара — частичный, на полку и в брак, деньги из кассы, отчёт и лимиты', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const tea = await ok('POST', '/products', { name: 'Чай 100г', price: 10000, costPrice: 6000, trackStock: true, stockQty: 20 }, owner);
    const nuts = await ok('POST', '/products', { name: 'Орехи', price: 80000, costPrice: 50000, byWeight: true, trackStock: true, stockQty: 3000 }, owner);
    const stock = async (id: number) => {
      const p = (await ok('GET', '/products', undefined, owner)).find((x: any) => x.id === id);
      return p.stockQty + (p.warehouseQty ?? 0);
    };
    const t0 = await stock(tea.id);
    const n0 = await stock(nuts.id);
    if ((await ok('GET', '/products', undefined, owner)).find((x: any) => x.id === tea.id).warehouseQty) {
      await ok('POST', `/products/${tea.id}/stock`, { kind: 'to_bar', qty: 20 }, owner);
      await ok('POST', `/products/${nuts.id}/stock`, { kind: 'to_bar', qty: 3000 }, owner);
    }
    // Чек: 3 чая (30 000) + 0,5 кг орехов (40 000) = 70 000
    const sale = await ok('POST', '/sales', { items: [{ productId: tea.id, qty: 3 }, { productId: nuts.id, qty: 500 }], settlement: { payments: [{ method: 'cash', amount: 70000 }] } });
    const saleId = sale.id ?? sale.sale?.id ?? (await pool.query('SELECT MAX(id) AS id FROM sales')).rows[0].id;

    // Кассир по умолчанию возвраты не делает; администратор — может
    assert.equal((await api('GET', `/sales/${saleId}/return-info`)).status, 403);
    const info = await ok('GET', `/sales/${saleId}/return-info`, undefined, admin);
    assert.equal(info.blocker, null);
    const teaLine = info.items.find((i: any) => i.name === 'Чай 100г');
    const nutLine = info.items.find((i: any) => i.name === 'Орехи');
    assert.equal(nutLine.qtyUnit, 1000);
    // Найти чек по номеру и по товару
    assert.ok((await ok('GET', `/sales/returnable?q=%23${saleId}`, undefined, admin)).some((x: any) => x.id === saleId));
    assert.ok((await ok('GET', `/sales/returnable?q=${encodeURIComponent('орех')}`, undefined, admin)).some((x: any) => x.id === saleId));

    const before = await ok('GET', '/reports?period=today', undefined, owner);
    const cashBefore = (await rpc().shifts.current()).shift!.expectedCash;
    // Без причины — нельзя; больше купленного — нельзя
    assert.equal((await api('POST', `/sales/${saleId}/returns`, { items: [{ saleItemId: teaLine.id, qty: 1, restock: true }], method: 'cash', reason: '' }, admin)).data.field, 'reason');
    assert.match((await api('POST', `/sales/${saleId}/returns`, { items: [{ saleItemId: teaLine.id, qty: 4, restock: true }], method: 'cash', reason: 'Передумал' }, admin)).data.error, /не больше 3/);

    // Возврат: 1 чай на полку (10 000) + 0,2 кг орехов в брак (16 000) = 26 000 наличными
    const r1 = await ok('POST', `/sales/${saleId}/returns`, {
      items: [{ saleItemId: teaLine.id, qty: 1, restock: true }, { saleItemId: nutLine.id, qty: 200, restock: false }],
      method: 'cash', reason: 'Передумал, орехи горькие',
    }, admin);
    assert.equal(r1.total, 26000);
    assert.equal(await stock(tea.id), t0 - 3 + 1, 'чай вернулся на полку');
    assert.equal(await stock(nuts.id), n0 - 500, 'брак на полку не вернулся');
    // Касса смены: минус 26 000; выручка −26 000; себестоимость −6 000 (только то, что на полке)
    assert.equal((await rpc().shifts.current()).shift!.expectedCash, cashBefore - 26000);
    const after = await ok('GET', '/reports?period=today', undefined, owner);
    assert.equal(before.directions.barRevenue - after.directions.barRevenue, 26000);
    assert.equal(before.directions.cogs - after.directions.cogs, 6000);
    assert.equal(after.directions.returns - (before.directions.returns ?? 0), 26000);

    // Остаток чека: 2 чая и 0,3 кг — последние единицы возвращаются ровно на остаток суммы
    const r2 = await ok('POST', `/sales/${saleId}/returns`, {
      items: [{ saleItemId: teaLine.id, qty: 2, restock: true }, { saleItemId: nutLine.id, qty: 300, restock: true }], method: 'card', reason: 'Вернул всё',
    }, admin);
    assert.equal(r2.total, 20000 + 24000);
    assert.equal(r1.total + r2.total, 70000, 'вернули ровно сумму чека');
    assert.match((await api('POST', `/sales/${saleId}/returns`, { items: [{ saleItemId: teaLine.id, qty: 1, restock: true }], method: 'cash', reason: 'Ещё' }, admin)).data.error, /не больше 0/);
    // Чек с возвратом не удалить; в списке продаж видно, сколько вернули
    assert.equal((await api('DELETE', `/sales/${saleId}`, { reason: 'тест' }, admin)).data.code, 'HAS_RETURNS');
    const listed = (await ok('GET', '/sales', undefined, admin)).find((x: any) => x.id === saleId);
    assert.equal(listed.returned, 70000);
    assert.equal(listed.editable, false);
    const audit = (await pool.query(`SELECT COUNT(*)::int AS n FROM audit_log WHERE action = 'sale.return' AND entity_id = $1`, [saleId])).rows[0].n;
    assert.equal(audit, 2);
  });

  test('магазин: поставщики — приход в долг и частично, оплата долга, лимиты и права', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 500000 });
    const soap = await ok('POST', '/products', { name: 'Мыло', price: 7000, costPrice: 4000, trackStock: true, stockQty: 0 }, owner);
    // Справочник: название уникально без учёта регистра; кассир не заводит
    const sup = await ok('POST', '/suppliers', { name: 'Оптовик Чорсу', phone: '+998901234567' }, owner);
    assert.equal((await api('POST', '/suppliers', { name: 'оптовик чорсу' }, owner)).data.field, 'name');
    assert.equal((await api('POST', '/suppliers', { name: 'Кассирский' })).status, 403);

    // Приход 100 шт × 4 000 = 400 000: оплачено сразу 150 000 наличными, остаток — долг
    const r1 = await ok('POST', '/products/receipts', { supplierId: sup.id, items: [{ productId: soap.id, qty: 100, unitCost: 4000 }], paidMethod: 'cash', paidAmount: 150000 }, admin);
    assert.deepEqual([r1.total, r1.paid, r1.debt], [400000, 150000, 250000]);
    // Второй приход по названию поставщика (найдётся тот же) — целиком в долг
    const r2 = await ok('POST', '/products/receipts', { supplier: 'ОПТОВИК ЧОРСУ', items: [{ productId: soap.id, qty: 10, unitCost: 4000 }] });
    assert.equal(r2.supplierId, sup.id);
    let card = await ok('GET', `/suppliers/${sup.id}`, undefined, owner);
    assert.deepEqual([card.bought, card.paid, card.debt, card.receipts], [440000, 150000, 290000, 2]);
    assert.equal(card.receiptsList.find((x: any) => x.id === r1.id).paidAtReceipt, 150000);
    // Новое название — новый поставщик
    const r3 = await ok('POST', '/products/receipts', { supplier: 'Ферма Каримова', items: [{ productId: soap.id, qty: 1, unitCost: 4000 }] });
    assert.notEqual(r3.supplierId, sup.id);
    // Оплаченного больше суммы прихода не бывает
    assert.equal((await api('POST', '/products/receipts', { supplierId: sup.id, items: [{ productId: soap.id, qty: 1, unitCost: 4000 }], paidMethod: 'card', paidAmount: 5000 }, admin)).data.field, 'paidAmount');

    // Оплата долга: кассиру без права на расходы и владельцу — нельзя; больше долга — нельзя
    assert.equal((await api('POST', `/suppliers/${sup.id}/payments`, { amount: 1000, method: 'cash' }, owner)).status, 403, 'владелец не платит из кассы');
    assert.equal((await api('POST', `/suppliers/${sup.id}/payments`, { amount: 1000, method: 'cash' })).status, 403);
    assert.match((await api('POST', `/suppliers/${sup.id}/payments`, { amount: 300000, method: 'cash' }, admin)).data.error, /Больше долга/);
    const cashBefore = (await rpc().shifts.current()).shift!.expectedCash;
    const pay = await ok('POST', `/suppliers/${sup.id}/payments`, { amount: 90000, method: 'cash', note: 'первая часть' }, admin);
    assert.equal(pay.debt, 200000);
    assert.equal((await rpc().shifts.current()).shift!.expectedCash, cashBefore - 90000, 'наличные — из кассы смены');
    const exp = (await pool.query('SELECT amount, category, payment_method FROM expenses WHERE id = $1', [pay.expenseId])).rows[0];
    assert.deepEqual([Number(exp.amount), exp.category, exp.payment_method], [90000, 'purchase', 'cash']);
    // Список: долг поставщика и общий; кассир видит только названия
    const list = await ok('GET', '/suppliers', undefined, owner);
    assert.equal(list.suppliers.find((x: any) => x.id === sup.id).debt, 200000);
    assert.ok(list.totalDebt >= 200000);
    const cashierList = await ok('GET', '/suppliers');
    assert.equal(cashierList.totalDebt, null);
    assert.equal(cashierList.suppliers[0].debt, undefined);

    // Удалили расход оплаты — оплата не считается, долг вернулся
    await pool.query('UPDATE expenses SET deleted_at = now() WHERE id = $1', [pay.expenseId]);
    card = await ok('GET', `/suppliers/${sup.id}`, undefined, owner);
    assert.equal(card.debt, 290000);
    assert.equal(card.payments.find((p: any) => p.id === pay.paymentId).cancelled, true);
    // Погасили весь долг — дальше платить нечего
    await ok('POST', `/suppliers/${sup.id}/payments`, { amount: 290000, method: 'card' }, admin);
    assert.equal((await api('POST', `/suppliers/${sup.id}/payments`, { amount: 1, method: 'card' }, admin)).data.code, 'NO_DEBT');
  });

  test('кафе: столы, заказ официанта, кухня, подача, оплата через кассу, отмены и скидка', async () => {
    const me = await ok('GET', '/auth/me', undefined, owner);
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'cafe', 'bar', 'shifts'])]);
    try {
      const login = async (u: string, pw: string) =>
        (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: pw }) })).json()).token;
      await ok('POST', '/users', { username: 'waiter1', password: 'waiter-pass-1', fullName: 'Жасур', role: 'waiter' }, admin);
      await ok('POST', '/users', { username: 'cook1', password: 'cook-pass-12', fullName: 'Шеф', role: 'cook' }, admin);
      const waiter = await login('waiter1', 'waiter-pass-1');
      const cook = await login('cook1', 'cook-pass-12');

      // Столы ведёт администратор
      assert.equal((await asApi(rpc(waiter).cafe.tables.save({ name: 'Стол 1' }))).status, 403);
      const t1 = await rpc(admin).cafe.tables.save({ name: 'Стол 1', zone: 'Зал', seats: 4 });
      const t2 = await rpc(admin).cafe.tables.save({ name: 'Стол 2', zone: 'Терраса', seats: 2 });
      const plov = await ok('POST', '/products', { name: 'Плов', price: 35000, costPrice: 15000, unit: 'portion', trackStock: false, category: 'Горячее' }, owner);
      const tea = await ok('POST', '/products', { name: 'Чай зелёный', price: 5000, costPrice: 500, trackStock: false, category: 'Напитки' }, owner);
      const cola = await ok('POST', '/products', { name: 'Кола 0.5', price: 9000, costPrice: 6000, trackStock: true, stockQty: 2, category: 'Напитки' }, owner);

      // Официант открывает заказ на стол; второй заказ на тот же стол — нельзя
      const o = await rpc(waiter).cafe.orders.open({ tableId: t1.id, guests: 3 });
      assert.equal((await asApi(rpc(waiter).cafe.orders.open({ tableId: t1.id }))).data.code, 'TABLE_BUSY');
      await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: plov.id });
      await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: plov.id, qty: 2 });
      await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: tea.id, qty: 2, note: 'без сахара' });
      // Сколько колы есть — столько и заказать
      assert.equal((await asApi(rpc(waiter).cafe.orders.addItem({ id: o.id, productId: cola.id, qty: 3 }))).data.code, 'OUT_OF_STOCK');
      let ord = await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: cola.id, qty: 1 });
      const plovLine = ord.items.find((i: any) => i.productId === plov.id)!;
      assert.equal(plovLine.qty, 3, 'одинаковые позиции складываются');
      assert.equal(ord.total, 3 * 35000 + 2 * 5000 + 9000);
      assert.equal(ord.newCount, 3);

      // До отправки на кухню повар ничего не видит; оплатить неотправленное нельзя
      assert.equal((await rpc(cook).cafe.kitchen.queue()).length, 0);
      await rpc(waiter).cafe.orders.updateItem({ itemId: plovLine.id, qty: 2 });
      ord = await rpc(waiter).cafe.orders.send({ id: o.id });
      assert.equal(ord.newCount, 0);
      const kitchen = await rpc(cook).cafe.kitchen.queue();
      assert.equal(kitchen.length, 3);
      assert.equal(kitchen.find((k: any) => k.name === 'Чай зелёный')?.note, 'без сахара');
      assert.equal(kitchen[0].tableName, 'Стол 1');
      // После кухни количество не поменять
      assert.equal((await asApi(rpc(waiter).cafe.orders.updateItem({ itemId: plovLine.id, qty: 5 }))).data.code, 'SENT');

      // Повар: готовлю → готово; официант статусы кухни не ставит, а подаёт
      assert.equal((await asApi(rpc(waiter).cafe.kitchen.setStatus({ itemId: plovLine.id, status: 'cooking' }))).status, 403);
      await rpc(cook).cafe.kitchen.setStatus({ itemId: plovLine.id, status: 'cooking' });
      ord = await rpc(cook).cafe.kitchen.setStatus({ itemId: plovLine.id, status: 'ready' });
      assert.equal(ord.readyCount, 1);
      assert.equal((await asApi(rpc(cook).cafe.kitchen.setStatus({ itemId: plovLine.id, status: 'served' }))).status, 403);
      await rpc(waiter).cafe.kitchen.setStatus({ itemId: plovLine.id, status: 'served' });
      // Напиток — подали сразу, без кухни
      const teaLine = ord.items.find((i: any) => i.productId === tea.id)!;
      await rpc(waiter).cafe.kitchen.setStatus({ itemId: teaLine.id, status: 'served' });

      // Отмена позиции с кухни: официанту — нельзя, кассиру — с причиной
      const colaLine = ord.items.find((i: any) => i.productId === cola.id)!;
      assert.equal((await asApi(rpc(waiter).cafe.orders.cancelItem({ itemId: colaLine.id, reason: 'передумали' }))).status, 403);
      assert.equal((await asApi(rpc().cafe.orders.cancelItem({ itemId: colaLine.id }))).data.field, 'reason');
      ord = await rpc().cafe.orders.cancelItem({ itemId: colaLine.id, reason: 'Гость передумал' });
      assert.equal(ord.total, 2 * 35000 + 2 * 5000);

      // Пересадка за другой стол
      ord = await rpc(waiter).cafe.orders.move({ id: o.id, tableId: t2.id });
      assert.equal(ord.tableName, 'Стол 2');

      // Счёт: официант без права оплаты — нет; кассир — через кассу смены
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 100000 });
      assert.equal((await asApi(rpc(waiter).cafe.orders.pay({ id: o.id, payRest: 'cash' }))).status, 403);
      // Оплата заказа — новый чек и списание склада: «Бар» и остатки узнают сразу (живые данные)
      const liveLib = await import('./core/live/index.js');
      const liveTopics: string[] = [];
      const liveSub = liveLib.subscribe((await ok('GET', '/auth/me')).businessId, undefined, (ev) => liveTopics.push(...ev.topics));
      const paid = await rpc().cafe.orders.pay({ id: o.id, payRest: 'cash' });
      await new Promise((r) => setTimeout(r, 300));
      liveSub.unsubscribe();
      const moved = (await pool.query(`SELECT 1 FROM stock_moves WHERE sale_id = $1`, [paid.saleId])).rowCount;
      assert.ok(liveTopics.includes('sales') && (!moved || liveTopics.includes('products')), `темы: ${liveTopics.join(', ')}, движений склада: ${moved}`);
      assert.equal(paid.status, 'paid');
      assert.equal(paid.total, 80000);
      const sale = (await pool.query('SELECT total, payment_method, order_id FROM sales WHERE id = $1', [paid.saleId])).rows[0];
      assert.deepEqual([Number(sale.total), sale.payment_method, sale.order_id], [80000, 'cash', o.id]);
      const lines = (await pool.query('SELECT product_name, qty, amount FROM sale_items WHERE sale_id = $1 ORDER BY id', [paid.saleId])).rows;
      assert.equal(lines.length, 2, 'отменённая кола не в чеке');
      // Стол свободен, кухня пустая, кола осталась на складе
      const board = await rpc(waiter).cafe.orders.board();
      assert.equal(board.orders.filter((x: any) => x.tableId === t2.id).length, 0);
      assert.equal((await rpc(cook).cafe.kitchen.queue()).length, 0);
      assert.equal((await ok('GET', '/products', undefined, owner)).find((p: any) => p.id === cola.id).stockQty, 2);
      assert.equal((await asApi(rpc(waiter).cafe.orders.addItem({ id: o.id, productId: tea.id }))).data.code, 'NOT_ACTIVE');

      // С собой: скидка 10% администратором; кола списывается со склада при оплате
      const take = await rpc(waiter).cafe.orders.open({ tableId: null, label: 'Самса с собой' });
      await rpc(waiter).cafe.orders.addItem({ id: take.id, productId: cola.id, qty: 2 });
      await rpc(waiter).cafe.orders.send({ id: take.id });
      const disc = await asApi(rpc(admin).cafe.orders.pay({ id: take.id, payRest: 'card', discount: { percent: 10 } }));
      assert.equal(disc.data.field, 'reason');
      const paid2 = await rpc(admin).cafe.orders.pay({ id: take.id, payRest: 'card', discount: { percent: 10, reason: 'Постоянный гость' } });
      assert.equal(paid2.discount, 1800);
      assert.equal(paid2.total, 16200);
      assert.equal((await ok('GET', '/products', undefined, owner)).find((p: any) => p.id === cola.id).stockQty, 0);

      // Пустой заказ официант отменяет сам; модуль выключен — раздел закрыт
      const empty = await rpc(waiter).cafe.orders.open({ tableId: t1.id });
      assert.equal((await rpc(waiter).cafe.orders.cancel({ id: empty.id })).status, 'cancelled');
    } finally {
      await setModules(oldModules);
    }
    assert.equal((await asApi(rpc().cafe.orders.board())).data.code, 'MODULE_OFF');
  });

  test('кафе: варианты и добавки блюд, обслуживание в счёте за столом', async () => {
    const me = await ok('GET', '/auth/me', undefined, owner);
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'cafe', 'bar', 'shifts'])]);
    try {
      const login = async (u: string, pw: string) =>
        (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: pw }) })).json()).token;
      const waiter = await login('waiter1', 'waiter-pass-1');
      const kebab = await ok('POST', '/products', { name: 'Шашлык (вар.)', price: 25000, costPrice: 10000, trackStock: false }, owner);
      // Группа выбора из одного варианта и вариант без группы — ошибки
      assert.equal((await api('PUT', `/products/${kebab.id}/options`, { options: [{ kind: 'one', group: 'Мясо', name: 'Баранина' }] }, owner)).data.field, 'options');
      assert.equal((await api('PUT', `/products/${kebab.id}/options`, { options: [{ kind: 'one', name: 'Баранина' }] }, owner)).data.field, 'options');
      assert.equal((await api('PUT', `/products/${kebab.id}/options`, { options: [] }, waiter)).status, 403);
      const saved = await ok('PUT', `/products/${kebab.id}/options`, {
        options: [
          { kind: 'one', group: 'Мясо', name: 'Говядина', priceDelta: 0 },
          { kind: 'one', group: 'Мясо', name: 'Баранина', priceDelta: 5000 },
          { kind: 'add', name: 'Лук', priceDelta: 0 },
          { kind: 'add', name: 'Соус', priceDelta: 2000 },
        ],
      }, owner);
      const [beef, lamb, onion, sauce] = saved.options;
      const menu = await ok('GET', '/products', undefined, waiter);
      assert.equal(menu.find((p: any) => p.id === kebab.id).options.length, 4);

      const t = await rpc(admin).cafe.tables.save({ name: 'Стол В' });
      await rpc(admin).cafe.settings.save({ servicePct: 10 });
      assert.equal((await asApi(rpc(admin).cafe.settings.save({ servicePct: 50 }))).status, 400);
      const o = await rpc(waiter).cafe.orders.open({ tableId: t.id });
      // Без выбора мяса — нельзя; два варианта мяса — нельзя
      assert.match((await asApi(rpc(waiter).cafe.orders.addItem({ id: o.id, productId: kebab.id }))).data.error, /Мясо/);
      assert.equal((await asApi(rpc(waiter).cafe.orders.addItem({ id: o.id, productId: kebab.id, options: [beef.id, lamb.id] }))).status, 400);
      await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: kebab.id, options: [lamb.id, sauce.id], qty: 2 });
      await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: kebab.id, options: [lamb.id, sauce.id] });
      let ord = await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: kebab.id, options: [beef.id, onion.id] });
      // Одинаковые варианты — одна строка, другие — отдельная; цена — с прибавками
      assert.equal(ord.items.length, 2);
      const lambLine = ord.items.find((i: any) => i.options.some((x: any) => x.name === 'Баранина'))!;
      assert.equal(lambLine.qty, 3);
      assert.equal(lambLine.price, 25000 + 5000 + 2000);
      assert.equal(ord.total, 3 * 32000 + 25000);
      ord = await rpc(waiter).cafe.orders.send({ id: o.id });
      const kitchen = await rpc().cafe.kitchen.queue();
      assert.deepEqual(kitchen.find((k: any) => k.orderId === o.id && k.qty === 3)?.options, ['Баранина', 'Соус']);

      // Счёт за столом: обслуживание 10% от суммы после скидки
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 100000 });
      const paid = await rpc(admin).cafe.orders.pay({ id: o.id, payRest: 'cash', discount: { amount: 1000, reason: 'Ждали долго' } });
      assert.equal(paid.service, 12000);
      assert.equal(paid.total, 121000 - 1000 + 12000);
      assert.equal(paid.serviceAmount, 12000);
      assert.equal(paid.discountAmount, 1000);
      const sale = (await pool.query('SELECT total FROM sales WHERE id = $1', [paid.saleId])).rows[0];
      assert.equal(Number(sale.total), 132000);
      // С собой — без обслуживания
      const take = await rpc(waiter).cafe.orders.open({ tableId: null });
      await rpc(waiter).cafe.orders.addItem({ id: take.id, productId: kebab.id, options: [beef.id] });
      await rpc(waiter).cafe.orders.send({ id: take.id });
      const paid2 = await rpc(admin).cafe.orders.pay({ id: take.id, payRest: 'card' });
      assert.equal(paid2.service, 0);
      assert.equal(paid2.total, 25000);
      await rpc(admin).cafe.settings.save({ servicePct: 0 });
    } finally {
      await setModules(oldModules);
    }
  });

  test('салон: материалы услуги списываются при оплате визита, себестоимость в отчёте, мастер цены закупки не видит', async () => {
    const me = await ok('GET', '/auth/me', undefined, owner);
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'salon', 'bar', 'shifts'])]);
    try {
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
      const master = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'master1', password: 'master-pass-1' }) })).json()).token;
      const stock = async (id: number) => {
        const p = (await ok('GET', '/products', undefined, owner)).find((x: any) => x.id === id);
        return p.stockQty + (p.warehouseQty ?? 0);
      };
      // Краска на вес (200 000 сум/кг), перчатки поштучно (1 000)
      const paint = await ok('POST', '/products', { name: 'Краска 7.1', price: 0, costPrice: 200000, byWeight: true, trackStock: true, stockQty: 1000, forSale: false }, owner);
      const gloves = await ok('POST', '/products', { name: 'Перчатки', price: 0, costPrice: 1000, trackStock: true, stockQty: 50, forSale: false }, owner);
      for (const id of [paint.id, gloves.id]) {
        const p = (await ok('GET', '/products', undefined, owner)).find((x: any) => x.id === id);
        if (p.warehouseQty) await ok('POST', `/products/${id}/stock`, { kind: 'to_bar', qty: p.warehouseQty }, admin);
      }
      const color = await rpc(admin).salon.services.save({ name: 'Окрашивание', price: 150000, durationMin: 90 });

      assert.equal((await asApi(rpc(master).salon.services.saveMaterials({ id: color.id, items: [{ ingredientId: paint.id, qty: 60 }] }))).status, 403, 'мастер материалы не настраивает');
      assert.equal((await asApi(rpc(admin).salon.services.saveMaterials({ id: color.id, items: [{ ingredientId: paint.id, qty: 60 }, { ingredientId: paint.id, qty: 10 }] }))).status, 400);
      const mat = await rpc(admin).salon.services.saveMaterials({ id: color.id, items: [{ ingredientId: paint.id, qty: 60 }, { ingredientId: gloves.id, qty: 1 }] });
      // 60 г × 200 000/кг + 1 × 1 000 = 13 000
      assert.equal(mat.cost, 13000);
      assert.equal((await rpc(admin).salon.services.list()).find((x: any) => x.id === color.id)!.materials?.cost, 13000);
      assert.equal((await rpc(master).salon.services.list()).find((x: any) => x.id === color.id)!.materials, null, 'цены закупки мастеру не видны');
      // Материал услуги — продукт; блюдом с техкартой стать не может
      assert.equal((await api('PUT', `/products/${paint.id}/recipe`, { items: [{ ingredientId: gloves.id, qty: 1 }] }, owner)).status, 400);

      // Визит: две услуги окрашивания → 120 г краски и 2 пары перчаток
      const before = await ok('GET', '/reports?period=today', undefined, owner);
      const v = await rpc().salon.visits.create({ kind: 'queue', serviceIds: [color.id], customer: { customerName: 'Мадина' } });
      await rpc(master).salon.visits.start({ id: v.id });
      await rpc(master).salon.visits.update({ id: v.id, serviceIds: [color.id, color.id] });
      await rpc(master).salon.visits.finish({ id: v.id });
      const paid = await rpc().salon.visits.close({ id: v.id, payRest: 'cash' });
      assert.equal(paid.status, 'done');
      assert.deepEqual([await stock(paint.id), await stock(gloves.id)], [1000 - 120, 48]);
      const row = (await pool.query('SELECT materials_cost FROM visits WHERE id = $1', [v.id])).rows[0];
      assert.equal(row.materials_cost, 26000);
      const moves = (await pool.query('SELECT visit_id, comment FROM stock_moves WHERE product_id = $1 ORDER BY id DESC LIMIT 1', [paint.id])).rows[0];
      assert.equal(moves.visit_id, v.id);
      assert.match(moves.comment, /Услуга «Окрашивание»/);
      const after = await ok('GET', '/reports?period=today', undefined, owner);
      assert.equal(after.directions.cogs - before.directions.cogs, 26000, 'материалы — в себестоимости');

      // Продукт из материалов не удаляется физически
      assert.equal((await ok('DELETE', `/products/${gloves.id}`, undefined, owner)).hidden, true);
      await rpc(admin).salon.services.saveMaterials({ id: color.id, items: [] });
    } finally {
      await setModules(oldModules);
    }
  });

  test('кафе: бронь стола → заказ, чаевые официанту и выдача из кассы, QR-меню без входа', async () => {
    const me = await ok('GET', '/auth/me', undefined, owner);
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'cafe', 'bar', 'shifts'])]);
    try {
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
      const login = async (u: string, pw: string) =>
        (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: pw }) })).json()).token;
      const waiter = await login('waiter1', 'waiter-pass-1');
      const waiterId = (await ok('GET', '/auth/me', undefined, waiter)).id;
      const t = await rpc(admin).cafe.tables.save({ name: 'Бронь-стол', seats: 6 });
      const lagman = await ok('POST', '/products', { name: 'Лагман', price: 30000, costPrice: 12000, trackStock: false, category: 'Горячее' }, owner);

      // Бронь на завтра 19:00 на 2 часа; пересечение на том же столе — нельзя, рядом по времени — можно
      const at = new Date(Date.now() + 26 * 3600_000);
      at.setMinutes(0, 0, 0);
      const r1 = await rpc(waiter).cafe.reservations.save({ tableId: t.id, customerName: 'Гость Брони', phone: '+998 90 111 22 33', guests: 4, startsAt: at.toISOString(), minutes: 120 });
      assert.equal(r1.status, 'booked');
      const clash = await asApi(rpc(waiter).cafe.reservations.save({ tableId: t.id, customerName: 'Другой', startsAt: new Date(at.getTime() + 3600_000).toISOString() }));
      assert.equal(clash.data.code, 'TABLE_BOOKED');
      const r2 = await rpc(waiter).cafe.reservations.save({ tableId: t.id, customerName: 'Поздний', startsAt: new Date(at.getTime() + 2 * 3600_000).toISOString() });
      const { config } = await import('./config.js');
      const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: config.businessTimezone }).format(new Date(at.getTime() + 2 * 3600_000));
      const day = await rpc(waiter).cafe.reservations.day({ date: ymd });
      assert.ok(day.some((x: any) => x.id === r2.id), 'бронь в списке дня');
      assert.equal((await asApi(rpc(waiter).cafe.reservations.noShow({ id: r2.id }))).status, 400, 'время ещё не наступило');
      await rpc(waiter).cafe.reservations.cancel({ id: r2.id, reason: 'Перенесли' });
      // Перенесли бронь на сейчас — гость пришёл: открывается заказ за столом
      const now = new Date(Date.now() + 60_000).toISOString();
      await rpc(waiter).cafe.reservations.save({ id: r1.id, tableId: t.id, customerId: r1.customerId, guests: 4, startsAt: now, minutes: 120 });
      const hall = await rpc(waiter).cafe.orders.board();
      assert.ok(hall.reservations.some((x: any) => x.id === r1.id), 'бронь видна в зале');
      const arrived = await rpc(waiter).cafe.reservations.arrive({ id: r1.id });
      assert.equal(arrived.status, 'arrived');
      assert.ok(arrived.orderId);
      assert.equal((await asApi(rpc(waiter).cafe.reservations.arrive({ id: r1.id }))).data.code, 'RESERVATION_CLOSED');

      // Заказ и оплата с чаевыми 5 000 наличными: в кассе, но не выручка
      const before = await ok('GET', '/reports?period=today', undefined, owner);
      await rpc(waiter).cafe.orders.addItem({ id: arrived.orderId, productId: lagman.id, qty: 2 });
      await rpc(waiter).cafe.orders.send({ id: arrived.orderId });
      const paid = await rpc().cafe.orders.pay({ id: arrived.orderId, payRest: 'card', tip: { amount: 5000, method: 'cash' } });
      assert.equal(paid.tip, 5000);
      const after = await ok('GET', '/reports?period=today', undefined, owner);
      assert.equal(after.cash.tips - before.cash.tips, 5000);
      assert.equal(after.kpi.revenue - before.kpi.revenue, paid.due, 'чаевые не в выручке');

      // Отчёт по официантам: официант видит только себя, управляющий — всех
      const q = { from: `${ymd.slice(0, 4)}-01-01`, to: ymd };
      const mine = await rpc(waiter).cafe.waiters.report(q);
      assert.ok(mine.rows.every((x: any) => x.userId === waiterId));
      const all = await rpc(owner).cafe.waiters.report(q);
      const w = all.rows.find((x: any) => x.userId === waiterId)!;
      assert.ok(w.orders >= 1 && w.tips >= 5000 && w.tipsOwed >= 5000);

      // Выдача чаевых — изъятие из кассы смены; больше остатка — нельзя; владелец кассу не трогает
      assert.equal((await asApi(rpc(owner).cafe.waiters.payoutTips({ userId: waiterId, amount: 3000 }))).status, 403);
      assert.equal((await asApi(rpc().cafe.waiters.payoutTips({ userId: waiterId, amount: w.tipsOwed + 1 }))).data.field, 'amount');
      await rpc().cafe.waiters.payoutTips({ userId: waiterId, amount: w.tipsOwed });
      const w2 = (await rpc(owner).cafe.waiters.report(q)).rows.find((x: any) => x.userId === waiterId)!;
      assert.equal(w2.tipsOwed, 0);

      // QR-меню: ссылка у управляющего, меню — без входа; чужой код — 404; смена кода гасит старый
      assert.equal((await asApi(rpc(waiter).cafe.menu.link())).status, 403);
      const { token } = await rpc(admin).cafe.menu.link();
      // Гость — без входа: клиент без заголовка Authorization
      const guest = createRpcClient<ServerFns>({ url: `${base}/rpc`, toError: (f) => Object.assign(new Error(f.body.error), f) as RpcFailure }).cafe.menu;
      const menu = await guest.guest({ token, table: t.id });
      assert.equal(menu.table, 'Бронь-стол');
      assert.ok(menu.categories.some((c: any) => c.items.some((i: any) => i.name === 'Лагман' && i.price === 30000)));
      assert.equal(JSON.stringify(menu).includes('costPrice'), false, 'себестоимость гостю не видна');
      assert.equal((await asApi(guest.guest({ token: 'nonexistenttoken123' }))).status, 404);
      const fresh = await rpc(admin).cafe.menu.resetLink();
      assert.notEqual(fresh.token, token);
      assert.equal((await asApi(guest.guest({ token }))).status, 404);
    } finally {
      await setModules(oldModules);
    }
  });

  test('техкарты: блюдо списывает продукты на кассе и в кафе, себестоимость из продуктов, сырьё не продаётся', async () => {
    const me = await ok('GET', '/auth/me', undefined, owner);
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'cafe', 'bar', 'shifts'])]);
    try {
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
      const stock = async (id: number) => {
        const p = (await ok('GET', '/products', undefined, owner)).find((x: any) => x.id === id);
        return p.stockQty + (p.warehouseQty ?? 0);
      };
      // Сырьё: рис и мясо на вес (цена закупки за кг), яйца поштучно; на экранах продажи их нет
      const rice = await ok('POST', '/products', { name: 'Рис девзира', price: 0, costPrice: 12000, byWeight: true, trackStock: true, stockQty: 5000, forSale: false }, owner);
      const meat = await ok('POST', '/products', { name: 'Баранина', price: 0, costPrice: 80000, byWeight: true, trackStock: true, stockQty: 3000, forSale: false }, owner);
      const egg = await ok('POST', '/products', { name: 'Яйцо', price: 0, costPrice: 1500, trackStock: true, stockQty: 30, forSale: false }, owner);
      for (const id of [rice.id, meat.id, egg.id]) {
        const p = (await ok('GET', '/products', undefined, owner)).find((x: any) => x.id === id);
        if (p.warehouseQty) await ok('POST', `/products/${id}/stock`, { kind: 'to_bar', qty: p.warehouseQty }, admin);
      }
      const plov = await ok('POST', '/products', { name: 'Плов (техкарта)', price: 35000, costPrice: 0, trackStock: true, stockQty: 0, unit: 'portion' }, owner);

      // Права и проверки состава
      assert.equal((await api('PUT', `/products/${plov.id}/recipe`, { items: [{ ingredientId: rice.id, qty: 150 }] })).status, 403, 'кассир техкарты не правит');
      assert.equal((await api('PUT', `/products/${plov.id}/recipe`, { items: [{ ingredientId: plov.id, qty: 1 }] }, owner)).status, 400, 'не из самого себя');
      assert.equal((await api('PUT', `/products/${plov.id}/recipe`, { items: [{ ingredientId: rice.id, qty: 100 }, { ingredientId: rice.id, qty: 50 }] }, owner)).status, 400, 'без повторов');
      const rec = await ok('PUT', `/products/${plov.id}/recipe`, { items: [{ ingredientId: rice.id, qty: 150 }, { ingredientId: meat.id, qty: 100 }, { ingredientId: egg.id, qty: 1 }] }, owner);
      // 150 г × 12 000/кг + 100 г × 80 000/кг + 1 × 1 500 = 1 800 + 8 000 + 1 500
      assert.equal(rec.cost, 11300);
      assert.equal(rec.items.length, 3);
      const salad = await ok('POST', '/products', { name: 'Салат', price: 15000, trackStock: false }, owner);
      assert.equal((await api('PUT', `/products/${salad.id}/recipe`, { items: [{ ingredientId: plov.id, qty: 1 }] }, owner)).status, 400, 'блюдо не продукт другого блюда');
      assert.equal((await api('PUT', `/products/${rice.id}/recipe`, { items: [{ ingredientId: egg.id, qty: 1 }] }, owner)).status, 400, 'у продукта техкарты нет своей техкарты');
      const weighed = await ok('POST', '/products', { name: 'Курага', price: 60000, byWeight: true, trackStock: false }, owner);
      assert.equal((await api('PUT', `/products/${weighed.id}/recipe`, { items: [{ ingredientId: egg.id, qty: 1 }] }, owner)).status, 400, 'на вес техкарты нет');
      assert.equal((await api('PUT', `/products/${plov.id}`, { name: 'Плов (техкарта)', price: 35000, byWeight: true }, owner)).data.field, 'byWeight');

      // В списке: состав, себестоимость из продуктов, своего остатка у блюда нет; сырьё помечено
      let list = await ok('GET', '/products', undefined, owner);
      const pl = list.find((x: any) => x.id === plov.id);
      assert.equal(pl.costPrice, 11300);
      assert.equal(pl.trackStock, false);
      assert.equal(pl.recipe.items.length, 3);
      assert.equal(list.find((x: any) => x.id === rice.id).forSale, false);
      assert.ok(!(await ok('GET', '/products/top?limit=24')).some((x: any) => x.id === rice.id), 'сырья нет в быстрых товарах');

      // Касса: сырьё не продать; 2 плова списывают 300 г риса, 200 г мяса, 2 яйца
      assert.equal((await api('POST', '/sales', { items: [{ productId: rice.id, qty: 100 }], settlement: { payments: [{ method: 'cash', amount: 0 }] } })).status, 400);
      const before = await ok('GET', '/reports?period=today', undefined, owner);
      const sale = await ok('POST', '/sales', { items: [{ productId: plov.id, qty: 2 }], settlement: { payments: [{ method: 'cash', amount: 70000 }] } });
      assert.deepEqual([await stock(rice.id), await stock(meat.id), await stock(egg.id)], [4700, 2800, 28]);
      const line = (await pool.query('SELECT unit_cost FROM sale_items WHERE sale_id = $1', [sale.id])).rows[0];
      assert.equal(line.unit_cost, 11300);
      const after = await ok('GET', '/reports?period=today', undefined, owner);
      assert.equal(after.directions.cogs - before.directions.cogs, 22600);
      const moves = (await pool.query(`SELECT comment FROM stock_moves WHERE sale_id = $1 AND product_id = $2`, [sale.id, rice.id])).rows;
      assert.match(moves[0].comment, /Техкарта «Плов \(техкарта\)» × 2/);

      // Удалили чек — продукты вернулись
      await ok('DELETE', `/sales/${sale.id}`, { reason: 'ошибка' }, admin);
      assert.deepEqual([await stock(rice.id), await stock(meat.id), await stock(egg.id)], [5000, 3000, 30]);

      // Кафе: сырьё в заказ не добавить; оплата заказа списывает продукты. Кухня не встаёт, если продукта не хватает
      const o = await rpc(admin).cafe.orders.open({});
      assert.equal((await asApi(rpc(admin).cafe.orders.addItem({ id: o.id, productId: egg.id }))).status, 400);
      await rpc(admin).cafe.orders.addItem({ id: o.id, productId: plov.id, qty: 31 });
      await rpc(admin).cafe.orders.send({ id: o.id });
      await rpc(admin).cafe.orders.pay({ id: o.id, payRest: 'cash' });
      assert.equal(await stock(egg.id), -1, 'яиц не хватило — ушли в минус, а не остановили кассу');
      assert.equal(await stock(rice.id), 5000 - 31 * 150);
      list = await ok('GET', '/products', undefined, owner);
      assert.equal(list.find((x: any) => x.id === egg.id).outOfStock, true);

      // Техкарту убрали — блюдо снова обычный товар
      const cleared = await ok('PUT', `/products/${plov.id}/recipe`, { items: [] }, owner);
      assert.equal(cleared.items.length, 0);
      // Продукт из техкарты не удаляется физически — скрывается
      const del = await ok('DELETE', `/products/${meat.id}`, undefined, owner);
      assert.equal(del.hidden, true);
    } finally {
      await setModules(oldModules);
    }
  });

  test('ревизия склада: считают кассиры, проводит админ, продажи во время ревизии не искажают итог', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const biz = await ok('GET', '/settings/business', undefined, owner);
    if (biz.separateWarehouse) await ok('PUT', '/settings/business', { ...biz, separateWarehouse: false }, owner);
    const stock = async (id: number) => (await ok('GET', '/products', undefined, owner)).find((x: any) => x.id === id).stockQty;
    // Отдельная категория, чтобы ревизия не задела товары других тестов
    const cat = 'Ревизия-тест';
    const juice = await ok('POST', '/products', { name: 'Сок яблочный', price: 9000, costPrice: 6000, trackStock: true, stockQty: 20, category: cat }, owner);
    const nuts = await ok('POST', '/products', { name: 'Фисташки', price: 120000, costPrice: 90000, byWeight: true, trackStock: true, stockQty: 2000, category: cat }, owner);
    const gum = await ok('POST', '/products', { name: 'Жвачка мята', price: 3000, costPrice: 1500, trackStock: true, stockQty: 10, category: cat }, owner);

    assert.equal((await api('POST', '/products/counts', { category: cat }, owner)).status, 403, 'владелец товар не двигает');
    const c = await ok('POST', '/products/counts', { category: cat, note: 'Конец месяца' });
    assert.equal(c.status, 'open');
    assert.equal(c.items.length, 3);
    assert.equal((await api('POST', '/products/counts', { category: cat })).data.code, 'COUNT_OPEN', 'вторая открытая ревизия на баре — нельзя');

    // Сок: в системе 20, на полке 18 → недостача 2 × 6 000; фисташки: 2 000 г, насчитали 2 150 г → излишек 150 г × 90 000/кг
    const r1 = await ok('PUT', `/products/counts/${c.id}/items/${juice.id}`, { countedQty: 18 });
    assert.equal(r1.expectedQty, 20);
    await ok('PUT', `/products/counts/${c.id}/items/${nuts.id}`, { countedQty: 2150 }, admin);
    // Жвачку сначала отметили, потом сняли отметку — её не трогаем
    await ok('PUT', `/products/counts/${c.id}/items/${gum.id}`, { countedQty: 3 });
    await ok('PUT', `/products/counts/${c.id}/items/${gum.id}`, { countedQty: null });

    // После подсчёта сок продолжают продавать: 3 штуки
    await ok('POST', '/sales', { items: [{ productId: juice.id, qty: 3 }], settlement: { payments: [{ method: 'cash', amount: 27000 }] } });
    assert.equal(await stock(juice.id), 17);

    const view = await ok('GET', `/products/counts/${c.id}`);
    assert.equal(view.countedItems, 2);
    assert.equal(view.items.find((i: any) => i.productId === gum.id).countedQty, null);

    assert.equal((await api('POST', `/products/counts/${c.id}/finish`, {})).status, 403, 'кассир не проводит');
    assert.equal((await api('POST', `/products/counts/${c.id}/finish`, {}, owner)).status, 403, 'владелец не проводит');
    const done = await ok('POST', `/products/counts/${c.id}/finish`, {}, admin);
    assert.equal(done.status, 'done');
    // 17 + (18 − 20) = 15: три проданных после подсчёта не «вернулись» и не потерялись
    assert.equal(await stock(juice.id), 15);
    assert.equal(await stock(nuts.id), 2150);
    assert.equal(await stock(gum.id), 10, 'непосчитанное не меняется');
    assert.equal(done.summary.changed, 2);
    assert.equal(done.shortageCost, 12000);
    assert.equal(done.surplusCost, 13500);
    const mv = (await pool.query(`SELECT qty_delta, kind, comment FROM stock_moves WHERE count_id = $1 AND product_id = $2`, [c.id, juice.id])).rows[0];
    assert.deepEqual([mv.qty_delta, mv.kind], [-2, 'revision']);
    assert.match(mv.comment, new RegExp(`Ревизия №${c.id}`));
    assert.equal((await api('PUT', `/products/counts/${c.id}/items/${gum.id}`, { countedQty: 1 })).data.code, 'NOT_OPEN');
    assert.equal((await api('POST', `/products/counts/${c.id}/finish`, {}, admin)).data.code, 'NOT_OPEN');

    // Новую можно начать и отменить; пустую — не провести
    const c2 = await ok('POST', '/products/counts', { category: cat });
    assert.equal((await api('POST', `/products/counts/${c2.id}/finish`, {}, admin)).data.code, 'EMPTY');
    assert.equal((await ok('POST', `/products/counts/${c2.id}/cancel`, {}, admin)).status, 'cancelled');
    const list = await ok('GET', '/products/counts', undefined, owner);
    assert.ok(list.find((x: any) => x.id === c.id && x.status === 'done' && x.changedItems === 2), 'владелец видит итог');
    assert.equal((await api('POST', '/products/counts', { category: 'Нет такой' })).data.code, 'EMPTY');
  });
  test('удаление товара: попавший в ревизию скрывается, а не падает; новый с вариантами удаляется насовсем', async () => {
    const cat = 'Удаление-тест';
    const counted = await ok('POST', '/products', { name: 'Только в ревизии', price: 1000, trackStock: true, category: cat }, admin);
    const c = await ok('POST', '/products/counts', { category: cat });
    assert.ok(c.items.some((x: any) => x.productId === counted.id), 'товар без движений попал в ревизию');
    // Раньше: внешний ключ ревизии → 500
    assert.deepEqual(await ok('DELETE', `/products/${counted.id}`, undefined, admin), { ok: true, hidden: true });
    await ok('POST', `/products/counts/${c.id}/cancel`, {}, admin);
    const plain = await ok('POST', '/products', { name: 'С вариантами', price: 1000, category: cat }, admin);
    await ok('PUT', `/products/${plain.id}/options`, { options: [{ kind: 'add', name: 'Лёд' }] }, admin);
    assert.deepEqual(await ok('DELETE', `/products/${plain.id}`, undefined, admin), { ok: true, hidden: false });
    assert.equal((await pool.query('SELECT 1 FROM products WHERE id = $1', [plain.id])).rowCount, 0);
    assert.equal((await api('DELETE', `/products/${plain.id}`, undefined, admin)).status, 404);
  });

  test('зарплата: оклад, смены, процент мастера, премии и штрафы, аванс из кассы, выплата остатка, права', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date()).slice(0, 7);
    await assert.rejects(rpc().payroll.list({ month }), rpcFails(403), 'кассир чужие зарплаты не видит');
    await assert.rejects(rpc(admin).payroll.list({ month }), rpcFails(403), 'администратору право выдают отдельно');
    await assert.rejects(rpc(owner).payroll.list({ month: '2026-13' }), rpcFails(400, 'VALIDATION', 'month'));

    const opId = (await pool.query(`SELECT id FROM users WHERE username = 'op'`)).rows[0].id;
    const ownerId = (await pool.query(`SELECT id FROM users WHERE username = 'owner'`)).rows[0].id;
    await assert.rejects(rpc(owner).payroll.setRates({ userId: ownerId, monthly: 1, perShift: 0 }), rpcFails(400), 'владельцу зарплату не считают');
    await rpc(owner).payroll.setRates({ userId: opId, monthly: 3_000_000, perShift: 100_000 });

    const view = await rpc(owner).payroll.list({ month });
    assert.ok(!view.rows.some((r) => r.username === 'owner'));
    let op = view.rows.find((r) => r.userId === opId)!;
    assert.ok(op.shifts >= 1, 'смены, которые кассир открыл в этом месяце');
    assert.equal(op.accrued, 3_000_000 + 100_000 * op.shifts);
    // Мастер: процент с оплаченных визитов месяца
    const m1 = view.rows.find((r) => r.username === 'master1')!;
    const c = (await pool.query(`SELECT COALESCE(SUM(v.commission_amount), 0)::int AS c FROM visits v JOIN users u ON u.id = v.master_id WHERE u.username = 'master1' AND v.status = 'done'`)).rows[0].c;
    assert.equal(m1.commission, c);
    assert.ok(m1.commission > 0);

    // Премия и штраф — с причиной
    await assert.rejects(rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'bonus', amount: 200_000 }), rpcFails(400, 'VALIDATION', 'note'));
    await rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'bonus', amount: 200_000, note: 'Лучшая смена' });
    await rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'penalty', amount: 50_000, note: 'Опоздание' });
    // Аванс наличными — расход «Зарплата» в кассе смены
    await assert.rejects(rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'advance', amount: 500_000 }), rpcFails(400, 'VALIDATION', 'method'));
    const adv = await rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'advance', amount: 500_000, method: 'cash' });
    const exp = (await pool.query(`SELECT e.category, e.payment_method, e.shift_id, e.amount::int AS amount FROM expenses e JOIN payroll_entries p ON p.expense_id = e.id WHERE p.id = $1`, [adv.id])).rows[0];
    assert.deepEqual([exp.category, exp.payment_method, exp.amount, exp.shift_id !== null], ['salary', 'cash', 500_000, true]);
    op = adv;
    const accrued = 3_000_000 + 100_000 * op.shifts + 200_000 - 50_000;
    assert.equal(op.accrued, accrued);
    assert.equal(op.due, accrued - 500_000);

    // Выплатить больше остатка нельзя; остаток — переводом
    await assert.rejects(rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'payout', amount: op.due + 1, method: 'card' }), rpcFails(400, 'OVERPAY', 'amount'));
    const paid = await rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'payout', amount: op.due, method: 'card' });
    assert.equal(paid.due, 0);

    // Аванс отменили — деньги вернулись в кассу (расход удалён), остаток снова к выплате
    const after = await rpc(owner).payroll.voidEntry({ id: adv.id });
    assert.equal(after?.due, 500_000);
    assert.ok((await pool.query('SELECT deleted_at FROM expenses e JOIN payroll_entries p ON p.expense_id = e.id WHERE p.id = $1', [adv.id])).rows[0].deleted_at);
    await assert.rejects(rpc(owner).payroll.voidEntry({ id: adv.id }), rpcFails(409, 'VOIDED'));
    // Запись о деньгах — с датой, отменённая — с датой отмены (датами, а не строками)
    const advRow = (await rpc(owner).payroll.list({ month })).rows.find((r) => r.userId === opId)!.entries.find((e) => e.id === adv.id)!;
    assert.ok(advRow.createdAt instanceof Date && advRow.voidedAt instanceof Date);

    // Своя зарплата — каждому, без чужих
    const me = await rpc().payroll.mine({ month });
    assert.equal(me.row?.userId, opId);
    assert.equal(me.row?.due, 500_000);
    assert.equal((await rpc().payroll.mine({})).month, month, 'без месяца — текущий');
    assert.equal(JSON.stringify(me).includes('master1'), false);
  });

  test('абонементы: продажа предоплатой, сессия списывает минуты, доплата за нехватку, зона и срок, отмена с возвратом', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const ps = await rpc(owner).club.stations.save({ name: 'PS абонемент', zone: 'PlayStation', hourlyRate: 30000 });
    const vr = await rpc(owner).club.stations.save({ name: 'VR абонемент', zone: 'VR', hourlyRate: 60000 });
    const mem = (t = operator) => rpc(t).club.memberships;
    await assert.rejects(mem().savePlan({ name: 'X', minutes: 600, price: 1 }), rpcFails(403), 'тарифы абонементов ведёт владелец/админ');
    const plan = await mem(owner).savePlan({ name: '10 часов PS', minutes: 600, price: 250000, validDays: 30, zone: 'PlayStation' });
    const small = await mem(owner).savePlan({ name: '1 час', minutes: 60, price: 30000 });

    // Продажа: только за деньги, сумма должна сойтись; деньги — предоплата
    const before = await ok('GET', '/reports?period=today', undefined, owner);
    assert.equal((await rpcError(mem().sell({ planId: plan.id, customer: { customerName: 'Абонент', phone: '+998907770011' }, settlement: { payments: [{ method: 'cash', amount: 1000 }] } })))?.body.field, 'payments');
    assert.equal((await rpcError(mem().sell({ planId: plan.id, customer: { customerName: 'Абонент', phone: '+998907770011' }, settlement: { payments: [], debt: { reason: 'x' } } } as never)))?.body.field, 'debt');
    const m = await mem().sell({ planId: plan.id, customer: { customerName: 'Абонент', phone: '+998907770011' }, payRest: 'cash' });
    assert.ok(m.soldAt instanceof Date, 'даты — датами');
    assert.equal(m.minutesLeft, 600);
    assert.equal(m.state, 'active');
    assert.ok(m.expiresAt);
    const after = await ok('GET', '/reports?period=today', undefined, owner);
    assert.equal(after.cash.prepaid - before.cash.prepaid, 250000, 'деньги абонемента — предоплата в кассе');
    assert.equal(after.kpi.revenue, before.kpi.revenue, 'в выручку — когда минуты сыграны');

    // Сессия 90 минут на PS: время оплачено абонементом, бар — деньгами
    const s1 = await rpc().club.sessions.start({ stationId: ps.id, customerId: m.customerId });
    await age(s1.id, 90);
    await ok('POST', '/sales', { items: [{ productId: productIds[2], qty: 1 }], sessionId: s1.id });
    // Оплата бара на сессии меняет чеки дня — «Бар» узнаёт об этом сразу (живые данные)
    const liveLib = await import('./core/live/index.js');
    const liveTopics: string[] = [];
    const liveSub = liveLib.subscribe((await ok('GET', '/auth/me')).businessId, undefined, (ev) => liveTopics.push(...ev.topics));
    const c1 = await rpc().club.sessions.close({ id: s1.id, membershipId: m.id, payRest: 'cash' });
    await new Promise((r) => setTimeout(r, 300));
    liveSub.unsubscribe();
    assert.ok(liveTopics.includes('sales'), `темы: ${liveTopics.join(', ')}`);
    assert.equal(c1.membershipMinutes, 90);
    assert.equal(c1.membershipAmount, 45000, '90 минут × 30 000/ч');
    assert.equal(c1.paidNow, 5000, 'бар — деньгами');
    assert.equal(c1.paymentMethod, 'mixed');
    const left = (await mem().ofCustomer({ customerId: m.customerId })).find((x) => x.id === m.id);
    assert.equal(left?.minutesLeft, 510);
    const rev = await ok('GET', '/reports?period=today', undefined, owner);
    assert.equal(rev.kpi.revenue - after.kpi.revenue, 45000 + 5000, 'выручка сессии — как обычно');

    // Зона: абонемент PlayStation на VR не работает
    const s2 = await rpc().club.sessions.start({ stationId: vr.id, customerId: m.customerId });
    await age(s2.id, 30);
    assert.match((await asApi(rpc().club.sessions.close({ id: s2.id, membershipId: m.id, payRest: 'cash' }))).data.error, /зоны «PlayStation»/);
    await rpc().club.sessions.close({ id: s2.id, payRest: 'cash' });

    // Нехватка: на абонементе 60 минут, сыграли 90 — 60 минут абонементом, 30 доплатой
    const m2 = await mem().sell({ planId: small.id, customer: { customerId: m.customerId }, payRest: 'card' });
    const s3 = await rpc().club.sessions.start({ stationId: ps.id, customerId: m.customerId });
    await age(s3.id, 90);
    const c3 = await rpc().club.sessions.close({ id: s3.id, membershipId: m2.id, payRest: 'cash' });
    assert.equal(c3.membershipMinutes, 60);
    assert.equal(c3.membershipAmount, 30000);
    assert.equal(c3.paidNow, 15000);
    // Пустой абонемент и чужой клиент — нельзя
    const s4 = await rpc().club.sessions.start({ stationId: ps.id, customerName: 'Другой гость' });
    await age(s4.id, 10);
    assert.equal((await asApi(rpc().club.sessions.close({ id: s4.id, membershipId: m.id, payRest: 'cash' }))).data.field, 'membershipId', 'чужой абонемент');
    assert.equal((await asApi(rpc().club.sessions.close({ id: s4.id, membershipId: m2.id, payRest: 'cash' }))).data.field, 'membershipId');
    await rpc().club.sessions.close({ id: s4.id, payRest: 'cash' });
    // Просроченный — нельзя
    await pool.query(`UPDATE customer_memberships SET expires_at = now() - interval '1 day' WHERE id = $1`, [m.id]);
    const s5 = await rpc().club.sessions.start({ stationId: ps.id, customerId: m.customerId });
    await age(s5.id, 10);
    assert.equal((await asApi(rpc().club.sessions.close({ id: s5.id, membershipId: m.id, payRest: 'cash' }))).data.code, 'MEMBERSHIP_EXPIRED');
    await rpc().club.sessions.close({ id: s5.id, payRest: 'cash' });
    await pool.query(`UPDATE customer_memberships SET expires_at = now() + interval '20 days' WHERE id = $1`, [m.id]);

    // Отмена: кассир не может; админ — с возвратом за остаток 510 из 600 минут
    await assert.rejects(mem().cancel({ id: m.id, reason: 'Переезд' }), rpcFails(403));
    const cancelled = await mem(admin).cancel({ id: m.id, reason: 'Переезд' });
    assert.equal(cancelled.state, 'cancelled');
    assert.equal(cancelled.refundAmount, Math.round((250000 * 510) / 600));
    await assert.rejects(mem(admin).cancel({ id: m.id, reason: 'Ещё раз' }), rpcFails(409, 'NOT_ACTIVE'));
    const list = await mem().list({ q: 'Абонент' });
    assert.ok(list.some((x) => x.id === m.id && x.state === 'cancelled'));
  });

  test('устройства кассы: подключение кодом, вход только с касс для сотрудников смены, отключение закрывает вход', async () => {
    const login = (username: string, device?: string, password = 'secret1') =>
      fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(device ? { 'X-Device-Token': device } : {}) }, body: JSON.stringify({ username, password }) });
    const cookieOf = (r: Response) => (r.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('gc_refresh='))?.split(';')[0] ?? '';

    assert.equal((await api('POST', '/devices', { name: 'Касса 1' })).status, 403, 'кассир устройства не заводит');
    const d = await ok('POST', '/devices', { name: 'Касса 1' }, owner);
    assert.match(d.code, /^\d{6}$/);
    const pair = (code: string) => fetch(base + '/devices/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
    const wrong = d.code === '000000' ? '111111' : '000000';
    assert.equal((await pair(wrong)).status, 400);
    // Планшет вводит код без входа сотрудника — открытые «Настройки → Устройства» всё равно узнают (живые данные)
    const liveLib = await import('./core/live/index.js');
    const bizId = (await ok('GET', '/auth/me', undefined, owner)).businessId;
    const liveTopics: string[] = [];
    const liveSub = liveLib.subscribe(bizId, undefined, (ev) => liveTopics.push(...ev.topics));
    const pr = await pair(d.code);
    assert.equal(pr.status, 200);
    await new Promise((r) => setTimeout(r, 300));
    liveSub.unsubscribe();
    assert.ok(liveTopics.includes('devices'), `темы: ${liveTopics.join(', ')}`);
    const { token, device } = await pr.json();
    assert.equal(device.name, 'Касса 1');
    assert.equal((await pair(d.code)).status, 400, 'код одноразовый');
    // Экран входа кассы: сотрудники бизнеса плитками
    const me = await (await fetch(base + '/devices/me', { headers: { 'X-Device-Token': token } })).json();
    assert.ok(me.staff.some((x: any) => x.username === 'op'));
    assert.equal((await fetch(base + '/devices/me', { headers: { 'X-Device-Token': 'nope' } })).status, 401);
    const list = await ok('GET', '/devices', undefined, owner);
    assert.equal(list.devices.find((x: any) => x.id === d.id).status, 'active');

    try {
      // Правило «только с касс»: личный телефон кассира больше не входит, касса — входит; админ — откуда угодно
      const oldCookie = cookieOf(await login('op'));
      await ok('PUT', '/devices/policy', { devicesOnly: true }, owner);
      assert.equal((await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: oldCookie } })).status, 401, 'вход с телефона закрыт сразу');
      const denied = await login('op');
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).code, 'DEVICE_REQUIRED');
      const onDevice = await login('op', token);
      assert.equal(onDevice.status, 200);
      const devCookie = cookieOf(onDevice);
      assert.equal((await login('adm', undefined, 'other-pass-1')).status, 200, 'администратор входит откуда угодно');
      const refreshed = await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: devCookie } });
      assert.equal(refreshed.status, 200, 'вход на кассе обновляется');
      const devCookie2 = cookieOf(refreshed);
      assert.equal((await ok('GET', '/devices', undefined, owner)).devices.find((x: any) => x.id === d.id).lastUser, 'Кассир');

      // Отключили устройство — вход на нём закрыт, ключ не действует
      await ok('POST', `/devices/${d.id}/revoke`, {}, owner);
      const after = await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: devCookie2 } });
      assert.equal(after.status, 401);
      const again = await login('op', token);
      assert.equal(again.status, 401);
      assert.equal((await again.json()).code, 'DEVICE_REVOKED');
    } finally {
      await ok('PUT', '/devices/policy', { devicesOnly: false }, owner);
      // Правило сбросило токены кассира — остальные тесты работают со свежим входом
      operator = (await (await login('op')).json()).token;
    }
  });

  test('лояльность: баллы за оплату деньгами, списание частью счёта как скидка, лимиты и поправка', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const st = await rpc(owner).club.stations.save({ name: 'Стол бонусов', hourlyRate: 60000 });
    const cust = await ok('POST', '/customers', { name: 'Бонусный Гость', phone: '+998 90 555 44 33', consent: true }, owner);
    // Выключено — баллы не копятся
    assert.equal((await api('PUT', '/loyalty/settings', { on: true, earnPct: 5, maxRedeemPct: 50 })).status, 403, 'настройки — у владельца');
    const s0 = await rpc().club.sessions.start({ stationId: st.id, customerId: cust.id });
    await age(s0.id, 60);
    await rpc().club.sessions.close({ id: s0.id, payRest: 'cash' });
    assert.equal((await ok('GET', `/loyalty/customers/${cust.id}`)).balance, 0);

    await ok('PUT', '/loyalty/settings', { on: true, earnPct: 5, maxRedeemPct: 50 }, owner);
    // Час за 60 000 — 5% = 3 000 баллов
    const s1 = await rpc().club.sessions.start({ stationId: st.id, customerId: cust.id });
    await age(s1.id, 60);
    const c1 = await rpc().club.sessions.close({ id: s1.id, payRest: 'cash' });
    assert.equal(c1.pointsEarned, 3000);
    let card = await ok('GET', `/loyalty/customers/${cust.id}?base=60000`);
    assert.equal(card.balance, 3000);
    assert.equal(card.canRedeem, 3000);

    // Списать больше баланса или больше половины счёта — нельзя
    const s2 = await rpc().club.sessions.start({ stationId: st.id, customerId: cust.id });
    await age(s2.id, 60);
    assert.equal((await asApi(rpc().club.sessions.close({ id: s2.id, payRest: 'cash', loyalty: { customerId: cust.id, redeem: 5000 } }))).data.field, 'loyalty');
    const before = await ok('GET', '/reports?period=today', undefined, owner);
    const c2 = await rpc().club.sessions.close({ id: s2.id, payRest: 'cash', loyalty: { customerId: cust.id, redeem: 3000 } });
    assert.equal(c2.pointsUsed, 3000);
    assert.equal(c2.totalAmount, 57000);
    // Списание — скидка: выручка 57 000, в кассе 57 000; за деньги снова начислено 5%
    const after = await ok('GET', '/reports?period=today', undefined, owner);
    assert.equal(after.kpi.revenue - before.kpi.revenue, 57000);
    assert.equal(after.cash.sessions - before.cash.sessions, 57000);
    assert.equal(c2.pointsEarned, 2850);
    card = await ok('GET', `/loyalty/customers/${cust.id}`);
    assert.equal(card.balance, 2850);
    assert.deepEqual(card.entries.slice(0, 2).map((e: any) => e.kind), ['earn', 'redeem']);

    // Поправка: кассир не может, владелец — да; в минус не уходит
    assert.equal((await api('POST', `/loyalty/customers/${cust.id}/adjust`, { delta: 1000, reason: 'Подарок' })).status, 403);
    assert.equal((await api('POST', `/loyalty/customers/${cust.id}/adjust`, { delta: -99999, reason: 'Ошибка' }, owner)).data.field, 'delta');
    card = await ok('POST', `/loyalty/customers/${cust.id}/adjust`, { delta: 1150, reason: 'День рождения' }, owner);
    assert.equal(card.balance, 4000);
    const set = await ok('GET', '/loyalty/settings', undefined, owner);
    assert.ok(set.outstanding >= 4000 && set.customers >= 1);
    // Быстрая продажа: начисление, списание частью чека, удаление чека откатывает баллы
    const pr = await ok('POST', '/products', { name: 'Бонус-товар', price: 20000, costPrice: 5000, trackStock: false }, owner);
    const sale1 = await ok('POST', '/sales', { items: [{ productId: pr.id, qty: 2 }], settlement: { payments: [{ method: 'cash', amount: 40000 }] }, loyalty: { customerId: cust.id, redeem: 0 } });
    assert.equal(sale1.pointsEarned, 2000);
    assert.equal((await ok('GET', `/loyalty/customers/${cust.id}`)).balance, 6000);
    const sale2 = await ok('POST', '/sales', { items: [{ productId: pr.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 14000 }] }, loyalty: { customerId: cust.id, redeem: 6000 } });
    assert.equal(sale2.total, 14000);
    assert.equal(sale2.pointsUsed, 6000);
    assert.equal(sale2.pointsEarned, 700);
    assert.equal((await ok('GET', `/loyalty/customers/${cust.id}`)).balance, 700);
    const items2 = (await pool.query('SELECT SUM(amount)::int AS s FROM sale_items WHERE sale_id = $1', [sale2.id])).rows[0].s;
    assert.equal(items2, 14000, 'баллы распределены по позициям');
    await ok('DELETE', `/sales/${sale2.id}`, { reason: 'Ошибка' }, admin);
    assert.equal((await ok('GET', `/loyalty/customers/${cust.id}`)).balance, 6000, 'удаление чека: списанные вернулись, начисленные сняты');
    // Возврат половины чека — снимаем половину начисленного
    const ret = await api('POST', `/sales/${sale1.id}/returns`, { items: [{ saleItemId: (await pool.query('SELECT id FROM sale_items WHERE sale_id = $1', [sale1.id])).rows[0].id, qty: 1, restock: true }], method: 'cash', reason: 'Не подошло' }, admin);
    assert.ok(ret.status === 200 || ret.status === 201, JSON.stringify(ret.data));
    assert.equal((await ok('GET', `/loyalty/customers/${cust.id}`)).balance, 5000, 'возврат половины чека — снята половина начисленного');

    await ok('PUT', '/loyalty/settings', { on: false, earnPct: 5, maxRedeemPct: 50 }, owner);
    // Выключили — списать нельзя
    const s3 = await rpc().club.sessions.start({ stationId: st.id, customerId: cust.id });
    await age(s3.id, 30);
    assert.equal((await asApi(rpc().club.sessions.close({ id: s3.id, payRest: 'cash', loyalty: { customerId: cust.id, redeem: 100 } }))).data.code, 'LOYALTY_OFF');
    await rpc().club.sessions.close({ id: s3.id, payRest: 'cash' });
  });

  test('Точки пачкой с характеристиками (ПК — не точка сайта); итоги дня владельцу в Telegram — привязка по одноразовой ссылке', async () => {
    // Сразу 3 приставки в зоне VIP
    const made = await rpc(owner).club.stations.createMany({ prefix: 'VIP PS', from: 1, count: 3, zone: 'VIP', hourlyRate: 15000, specs: 'PS 5 · 2 джойстика' });
    assert.deepEqual(made.names, ['VIP PS 1', 'VIP PS 2', 'VIP PS 3']);
    assert.equal((await rpcError(rpc(owner).club.stations.createMany({ prefix: 'vip ps', from: 3, count: 2, hourlyRate: 15000 })))?.body.code, 'DUPLICATE');
    assert.equal((await rpcError(rpc().club.stations.createMany({ prefix: 'VIP PS', from: 10, count: 2, hourlyRate: 15000 })))?.status, 403, 'точки заводит владелец/админ');
    const consoles = (await rpc().club.stations.list()).filter((x) => made.ids.includes(x.id));
    assert.ok(consoles.every((x) => x.icon === 'gamepad' && x.zone === 'VIP' && x.specs === 'PS 5 · 2 джойстика'));
    // Компьютеры клуба — через отдельное приложение: на сайте такого вида точки нет
    const pc = { hourlyRate: 15000, icon: 'pc' } as unknown as { hourlyRate: number };
    assert.equal((await rpcError(rpc(owner).club.stations.createMany({ prefix: 'ПК', from: 1, count: 2, ...pc })))?.status, 400);
    assert.equal((await rpcError(rpc(owner).club.stations.save({ name: 'ПК 1', ...pc })))?.status, 400);

    const tgLib = await import('./core/telegram/index.js');
    const calls: Array<{ method: string; body: any }> = [];
    tgLib.setTelegramSender(async (method, body) => {
      calls.push({ method, body });
      return { ok: true, result: {} };
    }, 'tillo_test_bot');
    const texts = () => calls.filter((c) => c.method === 'sendMessage').map((c) => String(c.body.text));
    const hook = (text: string, chatId = 7701) =>
      fetch(base + '/telegram/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': tgLib.webhookSecret() },
        body: JSON.stringify({ update_id: 1, message: { message_id: 1, chat: { id: chatId, type: 'private' }, from: { id: chatId, first_name: 'Босс' }, text } }),
      });
    try {
      assert.equal((await api('GET', '/telegram/owner')).status, 403, 'кассиру итоги бизнеса не положены');
      assert.equal((await ok('GET', '/telegram/owner', undefined, owner)).linked, false);
      const link = await ok('POST', '/telegram/owner/link', undefined, owner);
      const m = /start=u([0-9a-f]{32})$/.exec(link.url);
      assert.ok(m, link.url);
      // Чужой или выдуманный код — не привязывает
      await hook(`/start u${'0'.repeat(32)}`, 7702);
      assert.match(texts().at(-1)!, /устарела/);
      await hook(`/start u${m![1]}`);
      assert.match(texts().at(-1)!, /Готово/);
      assert.equal((await ok('GET', '/telegram/owner', undefined, owner)).linked, true);
      // Код одноразовый
      await hook(`/start u${m![1]}`, 7703);
      assert.match(texts().at(-1)!, /устарела/);
      // «Итоги сегодня» — по кнопке
      await hook('📊 Итоги сегодня');
      assert.match(texts().at(-1)!, /Сегодня, на сейчас/);
      assert.match(texts().at(-1)!, /Выручка: <b>/);
      // Чужой чат кнопкой итоги не получит
      calls.length = 0;
      await hook('📊 Итоги сегодня', 7704);
      assert.doesNotMatch(texts().join('\n'), /Выручка/);

      // Вечерняя рассылка — один раз в день после выбранного часа
      await ok('PUT', '/telegram/owner', { daily: true, dailyHour: 0 }, owner);
      calls.length = 0;
      await tgLib.telegramTick();
      assert.equal(texts().filter((x) => /Итоги дня/.test(x)).length, 1);
      await tgLib.telegramTick();
      assert.equal(texts().filter((x) => /Итоги дня/.test(x)).length, 1, 'без повтора');
      // Таблица не видна роли приложения вне системного режима
      assert.equal((await appPool.query('SELECT * FROM owner_telegram')).rowCount, 0);

      // Сессию забыли закрыть: предупреждение после выбранного числа часов и ещё одно — после суток
      assert.equal((await ok('GET', '/telegram/owner', undefined, owner)).longHours, 6, 'по умолчанию — через 6 часов');
      assert.equal((await api('PUT', '/telegram/owner', { daily: true, dailyHour: 0, longHours: 1 }, owner)).status, 400);
      const free = (await rpc().club.stations.list()).find((x) => x.isActive && !x.activeSession)!;
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
      const long = await rpc().club.sessions.start({ stationId: free.id });
      const longTexts = () => texts().filter((x) => x.startsWith('⏰'));
      calls.length = 0;
      await age(long.id, 5 * 60);
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 0, 'пять часов — ещё рано');
      await age(long.id, 6 * 60 + 10);
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 1);
      assert.match(longTexts()[0], /сессия идёт <b>6 ч 9 мин<\/b>/);
      assert.match(longTexts()[0], new RegExp(free.name));
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 1, 'без повтора');
      await age(long.id, 25 * 60);
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 2);
      assert.match(longTexts()[1], /Больше суток/);
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 2, 'после «больше суток» — тишина');
      // Выключено — не пишет и о новых
      await ok('PUT', '/telegram/owner', { daily: true, dailyHour: 0, longHours: 0 }, owner);
      assert.equal((await ok('GET', '/telegram/owner', undefined, owner)).longHours, 0);
      await pool.query('DELETE FROM session_alerts');
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 2);
      // Настройки без longHours (старая страница) порог не сбрасывают
      await ok('PUT', '/telegram/owner', { daily: true, dailyHour: 0 }, owner);
      assert.equal((await ok('GET', '/telegram/owner', undefined, owner)).longHours, 0);
      assert.equal((await appPool.query('SELECT * FROM session_alerts')).rowCount, 0);
      await rpc(admin).club.sessions.cancel({ id: long.id, reason: 'Тест' });
      await ok('DELETE', '/telegram/owner', undefined, owner);
      assert.equal((await ok('GET', '/telegram/owner', undefined, owner)).linked, false);
    } finally {
      tgLib.setTelegramSender(null, null);
    }
  });

  test('турниры: запись и взносы, сетка с проходами, результаты и сброс, финал и места, приз, отмена с возвратом', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const tn = (token = operator) => rpc(token).club.tournaments;
    const before = await ok('GET', '/reports?period=today', undefined, owner);
    const startsAt = new Date(Date.now() + 3600_000).toISOString();
    const t = await tn(owner).save({ name: 'Кубок FIFA', game: 'FIFA 25', entryFee: 50000, prizeFund: 150000, prizes: '1 место — 100 000', startsAt });
    assert.equal(t.status, 'registration');
    // Владелец ведёт турнир, но взносы в кассу не принимает
    assert.equal((await rpcError(tn(owner).saveTeam({ id: t.id, name: 'Игрок владельца', fee: { payRest: 'cash' } })))?.status, 403);

    let d: any;
    for (const n of ['Али', 'Бек', 'Сардор', 'Тимур']) d = await tn().saveTeam({ id: t.id, name: n, customer: { customerName: `Турнир ${n}` }, fee: { payRest: 'cash' } });
    d = await tn().saveTeam({ id: t.id, name: 'Жасур' });
    assert.equal((await rpcError(tn().saveTeam({ id: t.id, name: 'али' })))?.body.code, 'DUPLICATE');
    assert.equal((await rpcError(tn().start({ id: t.id })))?.body.code, 'FEES_UNPAID', 'без взноса сетку не строим');
    const jas = d.teams.find((x: any) => x.name === 'Жасур');
    d = await tn().payFee({ id: t.id, teamId: jas.id, settlement: { payments: [{ method: 'card', amount: 50000 }] } });
    assert.equal((await rpcError(tn().payFee({ id: t.id, teamId: jas.id, payRest: 'cash' })))?.body.code, 'FEE_PAID');
    assert.equal(d.feesCollected, 250000);
    assert.equal((await rpcError(tn(owner).save({ id: t.id, name: 'Кубок FIFA', entryFee: 60000, startsAt })))?.body.code, 'FEES_PAID');
    d = await tn().saveTeam({ id: t.id, name: 'Лишний', fee: { payRest: 'cash' } });
    const extra = d.teams.find((x: any) => x.name === 'Лишний');
    d = await tn().withdraw({ id: t.id, teamId: extra.id, reason: 'Не пришёл' });
    assert.equal(d.feesCollected, 250000, 'снятому вернули взнос');

    // 5 участников → сетка на 8: три прохода без соперника, 7 матчей, 3 раунда
    d = await tn().start({ id: t.id, shuffle: false });
    assert.equal(d.status, 'running');
    assert.equal(d.rounds, 3);
    assert.equal(d.matches.length, 7);
    assert.equal(d.matches.filter((m: any) => m.bye).length, 3);
    assert.equal((await rpcError(tn().saveTeam({ id: t.id, name: 'Поздно' })))?.body.code, 'TOURNAMENT_STARTED');
    const play = (m: any, s1: number, s2: number, extra: object = {}) => tn().saveResult({ id: t.id, matchId: m.id, score1: s1, score2: s2, ...extra });

    const r1 = d.matches.find((m: any) => m.round === 1 && !m.bye);
    assert.equal((await rpcError(tn().saveResult({ id: t.id, matchId: r1.id, score1: 1, score2: 1 })))?.body.field, 'winnerId', 'ничья — нужен прошедший');
    d = await play(r1, 1, 1, { winnerId: r1.team2Id, note: 'серия пенальти' });
    const semis = d.matches.filter((m: any) => m.round === 2);
    assert.ok(semis.every((m: any) => m.team1Id && m.team2Id), 'полуфиналы собраны');
    assert.equal(semis[0].team2Id, r1.team2Id);
    d = await play(semis[0], 3, 1, { mvp: 'Али' });
    assert.equal((await rpcError(tn().resetResult({ id: t.id, matchId: r1.id })))?.body.code, 'NEXT_PLAYED');
    d = await play(semis[1], 0, 2);
    const fin = d.matches.find((m: any) => m.round === 3);
    const station = (await rpc().club.stations.list())[0];
    const me = await ok('GET', '/auth/me', undefined, owner);
    if (!me.modules.includes('bookings')) await ok('PUT', '/settings/modules', { modules: [...me.modules, 'bookings'] }, owner);
    const at = new Date(Date.now() + 7200_000).toISOString();
    d = await tn().schedule({ id: t.id, matchId: fin.id, scheduledAt: at, stationIds: [station.id], minutes: 90 });
    assert.deepEqual(d.matches.find((m: any) => m.id === fin.id).stations, [station.name]);
    const hold = await pool.query(`SELECT status, customer_id, note FROM bookings WHERE tournament_match_id = $1 AND status = 'booked'`, [fin.id]);
    assert.equal(hold.rows.length, 1);
    assert.equal(hold.rows[0].customer_id, null);
    assert.match(hold.rows[0].note, /Турнир/);
    assert.equal((await rpcError(rpc().club.bookings.save({ stationId: station.id, customerName: 'Другой гость', startsAt: at, minutes: 30 })))?.body.code, 'BOOKING_OVERLAP');
    d = await play(fin, 2, 0);
    const released = await pool.query(`SELECT status FROM bookings WHERE tournament_match_id = $1`, [fin.id]);
    assert.ok(released.rows.length === 1 && released.rows[0].status === 'cancelled');
    assert.equal(d.status, 'finished');
    assert.equal(d.winnerTeamId, fin.team1Id);
    const place = (id: number) => d.teams.find((x: any) => x.id === id).place;
    assert.equal(place(fin.team1Id), 1);
    assert.equal(place(fin.team2Id), 2);
    assert.equal(d.teams.filter((x: any) => x.place === 3).length, 2);
    // Ошиблись в финале — сброс возвращает турнир в игру
    d = await tn().resetResult({ id: t.id, matchId: fin.id });
    assert.equal(d.status, 'running');
    assert.equal(d.winnerTeamId, null);
    d = await play(fin, 1, 3);
    assert.equal(d.winnerTeamId, fin.team2Id);

    // Приз деньгами — расход «Призы» из кассы; владелец не выдаёт
    assert.equal((await rpcError(tn(owner).payPrize({ id: t.id, teamId: d.winnerTeamId, amount: 100000, method: 'cash' })))?.status, 403);
    d = await tn().payPrize({ id: t.id, teamId: d.winnerTeamId, amount: 100000, method: 'cash', note: '1 место' });
    assert.equal(d.prizesPaid, 100000);
    const after = await ok('GET', '/reports?period=today', undefined, owner);
    assert.equal(after.directions.tournamentRevenue - before.directions.tournamentRevenue, 250000);
    assert.equal(after.kpi.revenue - before.kpi.revenue, 250000, 'взносы — выручка');
    assert.equal(after.cash.tournaments - before.cash.tournaments, 250000);
    assert.equal(after.card.tournaments - before.card.tournaments, 50000);
    assert.ok(after.expensesByCategory.some((x: any) => x.category === 'prize' && x.total >= 100000));

    // Отмена турнира возвращает внесённые взносы
    const t2 = await tn(owner).save({ name: 'Отменённый', entryFee: 30000, startsAt });
    await tn().saveTeam({ id: t2.id, name: 'Один', fee: { payRest: 'cash' } });
    assert.equal((await rpcError(tn(owner).cancel({ id: t2.id, reason: 'Мало участников' })))?.status, 403);
    const c2 = await tn().cancel({ id: t2.id, reason: 'Мало участников' });
    assert.equal(c2.status, 'cancelled');
    assert.equal(c2.feesCollected, 0);
    const list = await tn().list();
    assert.ok(list.some((x: any) => x.id === t.id && x.status === 'finished' && x.winnerName));
  });

  test('гостиница: предоплата при отмене и раннем выезде не теряется, мини-бар можно убрать', async () => {
    const oldModules: string[] = (await ok('GET', '/auth/me', undefined, owner)).modules;
    await setModules([...new Set([...oldModules, 'hotel', 'bar'])]);
    try {
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 100000 });
      const room = await rpc(admin).hotel.rooms.create({ name: 'Т-1', nightlyRate: 200000 });
      const room2 = await rpc(admin).hotel.rooms.create({ name: 'Т-2', nightlyRate: 200000 });
      const board = await rpc(admin).hotel.board();
      const today: string = board.today;
      const plus = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

      // Отмена брони с предоплатой: без решения — нельзя, с возвратом — платёж-возврат в кассе
      const b1 = await rpc(admin).hotel.stays.create({ roomId: room.id, guestName: 'Гость 1', arrivesOn: plus(5), departsOn: plus(7) });
      await rpc(admin).hotel.stays.prepay({ id: b1.id, method: 'cash', amount: 150000 });
      const noDecision = await asApi(rpc(admin).hotel.stays.cancel({ id: b1.id }));
      assert.equal(noDecision.status, 409);
      assert.equal(noDecision.data.code, 'PREPAID');
      await rpc(admin).hotel.stays.cancel({ id: b1.id, prepaid: 'cash' });
      const refunds = await pool.query(`SELECT amount FROM payments WHERE source = 'stay' AND kind = 'refund' AND note LIKE $1`, [`Гостиница #${b1.id}:%`]);
      assert.deepEqual(refunds.rows.map((r) => Number(r.amount)), [-150000]);

      // Ранний выезд: предоплата за 3 ночи, прожита 1 — разницу возвращаем
      const s2 = await rpc(admin).hotel.stays.create({ roomId: room2.id, guestName: 'Гость 2', arrivesOn: today, departsOn: plus(3), checkIn: true });
      await rpc(admin).hotel.stays.prepay({ id: s2.id, method: 'card', amount: 600000 });
      // Мини-бар: записали по ошибке — убрали
      const prod = (await pool.query(`SELECT id FROM products WHERE business_id = 1 AND is_active AND NOT by_weight ORDER BY id LIMIT 1`)).rows[0];
      await rpc(admin).hotel.stays.addCharge({ id: s2.id, productId: prod.id, qty: 1 });
      const charges = await rpc(admin).hotel.stays.charges({ id: s2.id });
      assert.equal(charges.length, 1);
      await rpc(admin).hotel.stays.removeCharge({ id: s2.id, chargeId: charges[0].id });
      assert.equal((await rpc(admin).hotel.stays.charges({ id: s2.id })).length, 0);
      const out = await rpc(admin).hotel.stays.checkout({ id: s2.id, method: 'card' });
      assert.equal(out.due, 0);
      assert.equal(out.refund, 400000);
      // После выезда номер ждёт уборки; закрытый номер не заселить
      const b3 = await rpc(admin).hotel.stays.create({ roomId: room2.id, guestName: 'Гость 3', arrivesOn: today, departsOn: plus(1) });
      await pool.query(`UPDATE hotel_rooms SET status = 'closed' WHERE id = $1`, [room2.id]);
      assert.equal((await asApi(rpc(admin).hotel.stays.checkIn({ id: b3.id }))).data.code, 'ROOM_CLOSED');
      await pool.query(`UPDATE hotel_rooms SET status = 'free' WHERE id = $1`, [room2.id]);
      await rpc(admin).hotel.stays.cancel({ id: b3.id });

      // Бонусы гостя при выезде: списание с остатка счёта и начисление за все деньги проживания
      await ok('PUT', '/loyalty/settings', { on: true, earnPct: 5, maxRedeemPct: 50 }, owner);
      try {
        const guest = await ok('POST', '/customers', { name: 'Гость бонусов', phone: '+998 90 777 11 22', consent: true }, owner);
        await ok('POST', `/loyalty/customers/${guest.id}/adjust`, { delta: 50000, reason: 'Подарок' }, owner);
        const s4 = await rpc(admin).hotel.stays.create({ roomId: room2.id, guestName: 'Гость бонусов', arrivesOn: today, departsOn: plus(1), checkIn: true });
        const out4 = await rpc(admin).hotel.stays.checkout({ id: s4.id, method: 'cash', loyalty: { customerId: guest.id, redeem: 50000 } });
        assert.equal(out4.pointsUsed, 50000);
        assert.equal(out4.due, 150000, 'ночь 200 000 − 50 000 баллами');
        assert.equal(out4.pointsEarned, 7500);
        assert.equal((await ok('GET', `/loyalty/customers/${guest.id}`)).balance, 7500);
      } finally {
        await ok('PUT', '/loyalty/settings', { on: false, earnPct: 5, maxRedeemPct: 50 }, owner);
      }
    } finally {
      await setModules(oldModules);
    }
  });

  test('автовыход при простое: настройка бизнеса, только для сотрудников', async () => {
    const biz = await ok('GET', '/settings/business', undefined, owner);
    assert.equal(biz.idleLogoutMin, 0);
    assert.equal((await ok('GET', '/auth/me')).idleLogoutMin, 0);
    const base = { name: biz.name, phone: biz.phone, address: biz.address, openTime: biz.openTime, closeTime: biz.closeTime };
    assert.equal((await api('PUT', '/settings/business', { ...base, idleLogoutMin: 20 }, owner)).status, 400);
    assert.equal((await api('PUT', '/settings/business', { ...base, idleLogoutMin: 15 })).status, 403);
    try {
      await ok('PUT', '/settings/business', { ...base, idleLogoutMin: 15 }, owner);
      assert.equal((await ok('GET', '/auth/me')).idleLogoutMin, 15);
      assert.equal((await ok('GET', '/auth/me', undefined, admin)).idleLogoutMin, 15);
      // Владельца автовыход не касается
      assert.equal((await ok('GET', '/auth/me', undefined, owner)).idleLogoutMin, 0);
    } finally {
      await ok('PUT', '/settings/business', { ...base, idleLogoutMin: 0 }, owner);
    }
  });

  test('платформа: входы сотрудников без данных клиентов', async () => {
    const rootRes = await fetch(base + '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Linux) Chrome/120.0' },
      body: JSON.stringify({ username: 'root', password: 'root-password-1' }),
    });
    const root = ((await rootRes.json()) as { token: string }).token;
    // Второй вход того же человека с того же браузера — не новая строка, а счётчик у устройства
    await fetch(base + '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Linux) Chrome/120.0' },
      body: JSON.stringify({ username: 'root', password: 'root-password-1' }),
    });
    const view = await ok('GET', '/platform/security', undefined, root);
    const mine = view.people.find((p: { username: string }) => p.username === 'root');
    assert.ok(mine, 'свой вход виден');
    assert.equal(mine.online, true);
    assert.ok(mine.sessionCount >= 2);
    const chrome = mine.devices.find((d: { device: string }) => d.device === 'Chrome · Linux');
    assert.ok(chrome && chrome.count >= 2, 'одинаковые входы — одной строкой со счётчиком');
    assert.equal(view.people.filter((p: { username: string }) => p.username === 'root').length, 1, 'человек — одной строкой');
    assert.equal(view.people.some((p: { username: string }) => p.username === 'owner'), true);
    assert.equal(view.totals.openSessions >= view.totals.people, true);
    assert.ok(Array.isArray(view.closed));
    assert.equal(JSON.stringify(view).includes('password'), false);
    assert.equal(JSON.stringify(view).includes('token_hash'), false);
    assert.equal((await api('GET', '/platform/security', undefined, operator)).status, 403);
  });

  test('салон: абонемент списывает визит и не берёт деньги за услугу второй раз', async () => {
    const me = await ok('GET', '/auth/me', undefined, owner);
    await setModules([...new Set([...me.modules, 'salon', 'shifts'])]);
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const users = await ok('GET', '/users', undefined, owner);
    const adm = users.users.find((u: { username: string }) => u.username === 'adm');
    await pool.query('UPDATE users SET is_master = TRUE WHERE id = $1', [adm.id]);
    const svc = await rpc(owner).salon.services.save({ name: 'Абонемент-стрижка', price: 80000, durationMin: 30 });
    const plan = await rpc(owner).salon.passes.savePlan({ name: '5 стрижек', visits: 5, price: 300000, serviceId: svc.id });
    const sold = await rpc(admin).salon.passes.sell({ planId: plan.id, customer: { customerName: 'Абонемент Салон' }, payRest: 'cash' });
    assert.equal(sold.visitsLeft, 5);
    const visit = await rpc(admin).salon.visits.create({ kind: 'queue', serviceIds: [svc.id], customer: { customerId: sold.customerId } });
    await rpc(admin).salon.visits.start({ id: visit.id, masterId: adm.id });
    await rpc(admin).salon.visits.finish({ id: visit.id });
    const paid = await rpc(admin).salon.visits.close({ id: visit.id, salonPassId: sold.id, settlement: { payments: [] } });
    assert.equal(paid.paymentMethod, 'membership');
    assert.equal(paid.passAmount, 80000);
    const left = await pool.query('SELECT visits_left FROM customer_salon_passes WHERE id = $1', [sold.id]);
    assert.equal(left.rows[0].visits_left, 4);
  });

  test('салон: сертификат закрывает визит на остаток и не берёт эти деньги второй раз', async () => {
    const me = await ok('GET', '/auth/me', undefined, owner);
    await setModules([...new Set([...me.modules, 'salon', 'shifts'])]);
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const users = await ok('GET', '/users', undefined, owner);
    const adm = users.users.find((u: { username: string }) => u.username === 'adm');
    await pool.query('UPDATE users SET is_master = TRUE WHERE id = $1', [adm.id]);
    const svc = await rpc(owner).salon.services.save({ name: 'Сертификат-укладка', price: 80000, durationMin: 30 });
    const card = await rpc(admin).salon.gifts.sell({ amount: 100000, recipientName: 'Маме', payRest: 'cash' });
    assert.equal(card.balance, 100000);
    assert.equal(String(card.code).length, 8);
    const found = await rpc(admin).salon.gifts.lookup({ code: card.code });
    assert.equal(found.id, card.id);
    const visit = await rpc(admin).salon.visits.create({ kind: 'queue', serviceIds: [svc.id] });
    await rpc(admin).salon.visits.start({ id: visit.id, masterId: adm.id });
    await rpc(admin).salon.visits.finish({ id: visit.id });
    const paid = await rpc(admin).salon.visits.close({ id: visit.id, giftCardId: card.id, settlement: { payments: [] } });
    assert.equal(paid.paymentMethod, 'certificate');
    assert.equal(paid.giftAmount, 80000);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM payments WHERE ref_type = 'visit' AND ref_id = $1`, [visit.id])).rows[0].n, 0);
    assert.equal((await pool.query('SELECT balance FROM salon_gift_cards WHERE id = $1', [card.id])).rows[0].balance, '20000');
    const again = await rpc(admin).salon.visits.create({ kind: 'queue', serviceIds: [svc.id] });
    await rpc(admin).salon.visits.start({ id: again.id, masterId: adm.id });
    await rpc(admin).salon.visits.finish({ id: again.id });
    const rest = await rpc(admin).salon.visits.close({ id: again.id, giftCardId: card.id, payRest: 'cash', settlement: { payments: [] } });
    assert.equal(rest.paymentMethod, 'mixed');
    assert.equal(rest.giftAmount, 20000);
    const cash = await pool.query(`SELECT amount FROM payments WHERE ref_type = 'visit' AND ref_id = $1`, [again.id]);
    assert.equal(cash.rows.length, 1);
    assert.equal(Number(cash.rows[0].amount), 60000);
    assert.equal((await pool.query('SELECT balance FROM salon_gift_cards WHERE id = $1', [card.id])).rows[0].balance, '0');
  });

  test('салон: формула краски и фото остаются у клиента', async () => {
    const me = await ok('GET', '/auth/me', undefined, owner);
    await setModules([...new Set([...me.modules, 'salon'])]);
    const customer = await ok('POST', '/customers', { name: 'Краска Клиент' }, admin);
    const note = await rpc(admin).salon.history.addColor({ id: customer.id, formula: '7/1 + оксид 6% 1:1, 35 мин' });
    assert.equal(note.formula.startsWith('7/1'), true);
    const visit = await rpc(admin).salon.visits.create({ kind: 'queue', customer: { customerId: customer.id } });
    const linked = await rpc(admin).salon.history.addColor({ id: customer.id, formula: 'корни 6/0', visitId: visit.id });
    assert.equal(linked.visitId, visit.id);
    const stranger = await rpc(admin).salon.visits.create({ kind: 'queue' });
    assert.equal((await asApi(rpc(admin).salon.history.addColor({ id: customer.id, formula: 'чужой визит', visitId: stranger.id }))).status, 400);
    const jpeg = Buffer.from(
      '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGf/9k=',
      'base64',
    );
    // Фото — файл во входе функции (multipart) и файл в ответе
    const photo = await rpc(admin).salon.history.addPhoto({ id: customer.id, visitId: visit.id, photo: new File([jpeg], 'p.jpg', { type: 'image/jpeg' }) });
    assert.equal(photo.visitId, visit.id);
    const got = await rpc(admin).salon.history.photo({ id: photo.id });
    assert.equal(got.type, 'image/jpeg');
    assert.equal(Buffer.from(await got.arrayBuffer()).equals(jpeg), true, 'фото возвращается байт в байт');
    // Не JPEG и слишком большое — отказ с понятным текстом; запрос больше 1 МБ — 413 до чтения тела
    const png = await asApi(rpc(admin).salon.history.addPhoto({ id: customer.id, photo: new File([jpeg], 'p.png', { type: 'image/png' }) }));
    assert.deepEqual([png.status, png.data.error], [400, 'Пришлите фото JPEG']);
    const big = await asApi(rpc(admin).salon.history.addPhoto({ id: customer.id, photo: new File([Buffer.alloc(600 * 1024)], 'b.jpg', { type: 'image/jpeg' }) }));
    assert.deepEqual([big.status, big.data.error], [400, 'Фото больше 500 КБ']);
    const huge = await asApi(rpc(admin).salon.history.addPhoto({ id: customer.id, photo: new File([Buffer.alloc(1100 * 1024)], 'h.jpg', { type: 'image/jpeg' }) }));
    assert.equal(huge.status, 413, 'больше 1 МБ — отказ до чтения тела (лимит Fastify и свой — одинаковые)');
    const hist = await rpc(admin).salon.history.get({ id: customer.id });
    assert.equal(hist.colors.length, 2);
    assert.equal(hist.photos[0].id, photo.id);
    assert.equal(hist.photos[0].canHide, true);
    await rpc(admin).salon.history.hidePhoto({ id: photo.id });
    assert.equal((await asApi(rpc(admin).salon.history.photo({ id: photo.id }))).status, 404);
    assert.equal((await rpc(admin).salon.history.get({ id: customer.id })).photos.length, 0);
  });

  test('магазин: заказ поставщику становится приходом, раньше кончается — раньше списывается', async () => {
    const biz = await ok('GET', '/settings/business', undefined, owner);
    if (biz.separateWarehouse) await ok('PUT', '/settings/business', { ...biz, separateWarehouse: false }, owner);
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const product = await ok('POST', '/products', { name: 'Молоко-срок', price: 8000, costPrice: 5000, trackStock: true, stockQty: 0 }, owner);
    const supplier = await ok('POST', '/suppliers', { name: 'Молочный двор' }, owner);
    const order = await ok('POST', '/products/supplier-orders', {
      supplierId: supplier.id,
      items: [
        { productId: product.id, qty: 2, unitCost: 5000, expiresOn: '2026-11-13' },
        { productId: product.id, qty: 3, unitCost: 5000, expiresOn: '2026-12-01' },
      ],
    }, owner);
    assert.equal(Number((await pool.query('SELECT stock_qty FROM products WHERE id = $1', [product.id])).rows[0].stock_qty), 0);
    const got = await ok('POST', `/products/supplier-orders/${order.id}/receive`, { paidMethod: null }, admin);
    assert.equal(got.itemsCount, 2);
    assert.equal(Number((await pool.query('SELECT stock_qty FROM products WHERE id = $1', [product.id])).rows[0].stock_qty), 5);
    await ok('POST', '/sales', { items: [{ productId: product.id, qty: 2 }], settlement: { payments: [{ method: 'cash', amount: 16000 }] } }, admin);
    const left = await pool.query<{ expires_on: Date | string; qty: number }>(
      'SELECT expires_on, qty FROM product_batches WHERE product_id = $1 AND qty > 0 ORDER BY expires_on',
      [product.id],
    );
    assert.equal(left.rows.length, 1);
    const exp = left.rows[0].expires_on;
    assert.equal(exp instanceof Date ? exp.toISOString().slice(0, 10) : String(exp).slice(0, 10), '2026-12-01');
    assert.equal(Number(left.rows[0].qty), 3);
    const extra = await ok('POST', '/products/supplier-orders', { supplierId: supplier.id, items: [{ productId: product.id, qty: 9, unitCost: 1000 }] }, owner);
    await ok('POST', `/products/supplier-orders/${extra.id}/cancel`, {}, owner);
    assert.equal(Number((await pool.query('SELECT stock_qty FROM products WHERE id = $1', [product.id])).rows[0].stock_qty), 3);
  });

  test('гостиница: сезон фиксирует цену ночей, паспорт виден на доске', async () => {
    const oldModules: string[] = (await ok('GET', '/auth/me', undefined, owner)).modules;
    await setModules([...new Set([...oldModules, 'hotel'])]);
    const room = await rpc(admin).hotel.rooms.create({ name: 'Сезон-1', nightlyRate: 100000 });
    await rpc(admin).hotel.seasons.save({ name: 'Новый год', startsOn: '2027-01-01', endsOn: '2027-01-10', nightlyRate: 300000 });
    const stay = await rpc(admin).hotel.stays.create({
      roomId: room.id, guestName: 'Паспорт Гость', passport: 'AA1234567', arrivesOn: '2027-01-02', departsOn: '2027-01-04',
    });
    const plain = await rpc(admin).hotel.stays.create({
      roomId: room.id, guestName: 'Обычная ночь', arrivesOn: '2027-02-01', departsOn: '2027-02-02',
    });
    const board = await rpc(admin).hotel.board();
    const mine = board.rooms.flatMap((r) => r.stays);
    assert.equal(mine.find((s) => s.id === stay.id)?.amount, 600000);
    assert.equal(mine.find((s) => s.id === stay.id)?.passport, 'AA1234567');
    assert.equal(mine.find((s) => s.id === plain.id)?.amount, 100000);
  });

  test('группы бизнесов: владелец объединяет свои бизнесы, общий отчёт; чужие и уже сгруппированные — нельзя', async () => {
    const login = async (username: string, password: string) => {
      const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      return (await r.json()) as any;
    };
    const root = (await login('root', 'root-password-1')).token;
    const c = await ok('POST', '/platform/businesses', { name: 'Клуб Группы', ownerUsername: 'grp', ownerFullName: 'Ислом' }, root);
    const first = (await login('grp', c.owner.tempPassword)).token;
    await ok('POST', '/auth/change-password', { currentPassword: c.owner.tempPassword, newPassword: 'grp-pass-12' }, first);
    let tok = (await login('grp', 'grp-pass-12')).token;
    const A = c.id as number;
    const cafe = await ok('POST', '/account/businesses', { name: 'Кафе Группы', industry: 'cafe' }, tok);
    await ok('POST', '/settings/onboarding', { name: 'Кафе Группы', modules: ['cafe', 'bar', 'shifts'] }, cafe.token);
    const hotel = await ok('POST', '/account/businesses', { name: 'Отель Группы', industry: 'hotel' }, cafe.token);
    await ok('POST', '/settings/onboarding', { name: 'Отель Группы', modules: ['hotel', 'shifts'] }, hotel.token);
    const B = cafe.user.businessId as number;
    const C = hotel.user.businessId as number;
    tok = hotel.token;

    assert.equal((await api('GET', '/groups')).status, 403, 'группы — у владельца');
    let g = await ok('GET', '/groups', undefined, tok);
    assert.deepEqual(g.candidates.map((x: any) => x.businessId).sort(), [A, B, C].sort());
    assert.equal(g.groups.length, 0);
    assert.equal((await api('POST', '/groups', { name: 'Одна', businessIds: [A] }, tok)).data.field, 'businessIds');
    assert.equal((await api('POST', '/groups', { name: 'Чужой', businessIds: [A, 1] }, tok)).status, 403, 'чужой бизнес не объединить');

    g = await ok('POST', '/groups', { name: 'Группа Ислома', businessIds: [A, B] }, tok);
    const id = g.groups[0].id;
    assert.deepEqual(g.groups[0].businesses.map((x: any) => x.businessId).sort(), [A, B].sort());
    assert.deepEqual(g.candidates.map((x: any) => x.businessId), [C]);
    const share = (k: string) => g.groups[0].shares.find((x: any) => x.key === k);
    assert.equal(share('report').on, true, 'общий отчёт есть у любой группы');
    assert.equal(share('customers').on, false, 'остальное по умолчанию раздельно');
    assert.equal((await api('POST', '/groups', { name: 'Вторая', businessIds: [B, C] }, tok)).data.code, 'IN_GROUP', 'бизнес — только в одной группе');

    g = await ok('POST', `/groups/${id}/businesses`, { businessId: C }, tok);
    assert.equal(g.groups[0].businesses.length, 3);
    assert.equal((await api('GET', `/groups`, undefined, owner)).data.groups.length, 0, 'другой владелец чужих групп не видит');
    assert.equal((await api('PUT', `/groups/${id}`, { name: 'Взлом' }, owner)).status, 404);

    // Общий отчёт: итог группы — сумма её бизнесов
    const ov = await ok('GET', '/account/overview', undefined, tok);
    const og = ov.groups.find((x: any) => x.id === id);
    const members = ov.businesses.filter((b: any) => b.groupId === id);
    assert.equal(members.length, 3);
    assert.equal(og.total.numbers.revenue, members.reduce((s: number, b: any) => s + b.numbers.revenue, 0));

    g = await ok('PUT', `/groups/${id}`, { name: 'Сеть Ислома' }, tok);
    assert.equal(g.groups[0].name, 'Сеть Ислома');
    g = await ok('DELETE', `/groups/${id}/businesses/${C}`, undefined, tok);
    assert.equal(g.groups[0].businesses.length, 2);
    // Остался бы один бизнес — группа распускается
    g = await ok('DELETE', `/groups/${id}/businesses/${B}`, undefined, tok);
    assert.equal(g.groups.length, 0);
    assert.equal(g.candidates.length, 3);
    g = await ok('POST', '/groups', { name: 'Снова', businessIds: [A, B, C] }, tok);
    g = await ok('DELETE', `/groups/${g.groups[0].id}`, undefined, tok);
    assert.equal(g.groups.length, 0);
  });

  test('группа: общие клиенты (поиск, карточка, общий стоп-лист) и общие баллы по телефону; выключили — баллы вернулись', async () => {
    const login = async (username: string, password: string) => {
      const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      return (await r.json()) as any;
    };
    const root = (await login('root', 'root-password-1')).token;
    const c = await ok('POST', '/platform/businesses', { name: 'Клуб Баллов', ownerUsername: 'grp2', ownerFullName: 'Бек' }, root);
    const first = (await login('grp2', c.owner.tempPassword)).token;
    await ok('POST', '/auth/change-password', { currentPassword: c.owner.tempPassword, newPassword: 'grp2-pass-12' }, first);
    const A = c.id as number;
    const cafe = await ok('POST', '/account/businesses', { name: 'Кафе Баллов', industry: 'cafe' }, (await login('grp2', 'grp2-pass-12')).token);
    await ok('POST', '/settings/onboarding', { name: 'Кафе Баллов', modules: ['cafe', 'bar'] }, cafe.token);
    const B = cafe.user.businessId as number;
    const tokB = cafe.token as string;
    const tokA = (await ok('POST', '/auth/switch', { businessId: A }, tokB)).token as string;

    // В клубе: клиент с телефоном и 500 баллов
    await ok('PUT', '/loyalty/settings', { on: true, earnPct: 10, maxRedeemPct: 50 }, tokA);
    const ali = await ok('POST', '/customers', { name: 'Али Группа', phone: '+998 90 111 22 33' }, tokA);
    await ok('POST', `/loyalty/customers/${ali.id}/adjust`, { delta: 500, reason: 'Подарок' }, tokA);
    assert.equal((await ok('GET', '/customers?q=Али Группа', undefined, tokB)).length, 0, 'без группы бизнесы друг друга не видят');

    const g = await ok('POST', '/groups', { name: 'Бек Групп', businessIds: [A, B] }, tokA);
    const gid = g.groups[0].id;
    assert.equal((await api('PUT', `/groups/${gid}/shares`, { shares: ['loyalty'] }, tokA)).data.code, 'INCOMPATIBLE', 'баллы — только с общими клиентами');
    await ok('PUT', `/groups/${gid}/shares`, { shares: ['customers'] }, tokA);

    // Общие клиенты: кафе находит клиента клуба и заводит у себя карточку (долги и лимиты — свои)
    const found = await ok('GET', '/customers?q=Али Группа', undefined, tokB);
    assert.equal(found.length, 1);
    assert.equal(found[0].fromGroup, 'Клуб Баллов');
    const mine = await ok('POST', `/customers/${found[0].id}/adopt`, {}, tokB);
    assert.notEqual(mine.id, ali.id);
    assert.equal((await ok('POST', `/customers/${found[0].id}/adopt`, {}, tokB)).id, mine.id, 'повторно — та же карточка');
    assert.equal((await ok('GET', '/customers?q=Али Группа', undefined, tokB)).filter((x: any) => !x.fromGroup).length, 1);
    assert.equal((await api('POST', `/customers/${ali.id}/adopt`, {}, owner)).status, 403, 'чужой бизнес не забирает клиентов группы');

    // Стоп-лист общий: поставили в клубе — стоит и в кафе; сняли в кафе — снят и в клубе
    const card = (id: number, t: string) => ok('GET', `/customers/${id}`, undefined, t);
    const upd = async (id: number, t: string, trustStatus: string) => {
      const cur = await card(id, t);
      await ok('PUT', `/customers/${id}`, { name: cur.name, phone: cur.phone, note: cur.note ?? '', defaultDiscountPct: cur.defaultDiscountPct ?? 0, isActive: true, trustStatus, statusReason: 'Проверка группы' }, t);
    };
    await upd(ali.id, tokA, 'stop');
    assert.equal((await card(mine.id, tokB)).trustStatus, 'stop');
    await upd(mine.id, tokB, 'normal');
    assert.equal((await card(ali.id, tokA)).trustStatus, 'normal');

    // Общие баллы: 500 баллов клуба — в копилке группы, правила — с клуба (10%)
    await ok('PUT', `/groups/${gid}/shares`, { shares: ['customers', 'loyalty'] }, tokA);
    const st = await ok('GET', '/loyalty/status', undefined, tokB);
    assert.deepEqual([st.on, st.earnPct, st.group], [true, 10, 'Бек Групп']);
    assert.equal((await ok('GET', `/loyalty/customers/${mine.id}`, undefined, tokB)).balance, 500);
    assert.equal((await ok('GET', `/loyalty/customers/${ali.id}`, undefined, tokA)).balance, 500);
    // Начисление в кафе — в общую копилку: клуб видит те же баллы
    await ok('POST', `/loyalty/customers/${mine.id}/adjust`, { delta: 1000, reason: 'Покупка в кафе' }, tokB);
    assert.equal((await ok('GET', `/loyalty/customers/${ali.id}`, undefined, tokA)).balance, 1500, 'клуб видит баллы, заработанные в кафе');
    assert.equal((await api('POST', `/loyalty/customers/${ali.id}/adjust`, { delta: -2000, reason: 'Слишком много' }, tokA)).data.field, 'delta', 'в минус не уходит');
    // Правила общих баллов меняет владелец (и они одни на группу)
    await ok('PUT', '/loyalty/settings', { on: true, earnPct: 5, maxRedeemPct: 50 }, tokB);
    assert.equal((await ok('GET', '/loyalty/status', undefined, tokA)).earnPct, 5);

    // Выключили общие баллы — баланс вернулся в бизнес, где клиент копил последним (кафе)
    await ok('PUT', `/groups/${gid}/shares`, { shares: ['customers'] }, tokA);
    assert.equal((await ok('GET', `/loyalty/customers/${mine.id}`, undefined, tokB)).balance, 1500);
    assert.equal((await ok('GET', `/loyalty/customers/${ali.id}`, undefined, tokA)).balance, 0);
    assert.equal((await ok('GET', '/loyalty/status', undefined, tokB)).group, null);
    await ok('DELETE', `/groups/${gid}`, undefined, tokA);
    assert.equal((await ok('GET', '/customers?q=Али Группа', undefined, tokB)).filter((x: any) => x.fromGroup).length, 0, 'группу распустили — поиск только свой');
  });

  test('группа: общий каталог — карточки общие (по штрихкоду и названию), своя цена, остатки у каждого свои', async () => {
    const login = async (username: string, password: string) => {
      const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      return (await r.json()) as any;
    };
    const root = (await login('root', 'root-password-1')).token;
    const c = await ok('POST', '/platform/businesses', { name: 'Клуб Каталога', ownerUsername: 'grp3', ownerFullName: 'Тимур' }, root);
    const first = (await login('grp3', c.owner.tempPassword)).token;
    await ok('POST', '/auth/change-password', { currentPassword: c.owner.tempPassword, newPassword: 'grp3-pass-12' }, first);
    const A = c.id as number;
    const cafe = await ok('POST', '/account/businesses', { name: 'Кафе Каталога', industry: 'cafe' }, (await login('grp3', 'grp3-pass-12')).token);
    await ok('POST', '/settings/onboarding', { name: 'Кафе Каталога', modules: ['cafe', 'bar'] }, cafe.token);
    const B = cafe.user.businessId as number;
    const tokB = cafe.token as string;
    const tokA = (await ok('POST', '/auth/switch', { businessId: A }, tokB)).token as string;
    await ok('PUT', '/settings/modules', { modules: [...new Set([...(await ok('GET', '/auth/me', undefined, tokA)).modules, 'bar'])] }, tokA);

    await ok('POST', '/products', { name: 'Кола', price: 8000, barcode: '4780001', trackStock: true, stockQty: 10 }, tokA);
    await ok('POST', '/products', { name: 'Чипсы', price: 5000 }, tokA);
    await ok('POST', '/products', { name: 'Кола 0.5', price: 9000, barcode: '4780001' }, tokB);
    await ok('POST', '/products', { name: 'Плов', price: 30000, trackStock: false }, tokB);
    const list = async (t: string) => (await ok('GET', '/products', undefined, t)) as any[];
    const byName = async (t: string, n: string) => (await list(t)).find((x) => x.name === n);

    const g = await ok('POST', '/groups', { name: 'Тимур Групп', businessIds: [A, B] }, tokA);
    const gid = g.groups[0].id;
    await ok('PUT', `/groups/${gid}/shares`, { shares: ['catalog'] }, tokA);

    // Кола по штрихкоду — одна карточка (название и цена — из первого бизнеса), у кафе своя цена осталась
    const colaB = (await list(tokB)).filter((x) => x.barcode === '4780001');
    assert.equal(colaB.length, 1);
    assert.deepEqual([colaB[0].name, colaB[0].price, colaB[0].ownPrice, colaB[0].groupPrice, colaB[0].inGroupCatalog], ['Кола', 9000, true, 8000, true]);
    // Чего не было — появилось с нулевым остатком; остатки у каждого свои
    const chipsB = await byName(tokB, 'Чипсы');
    assert.equal(chipsB.stockQty, 0);
    assert.equal((await byName(tokA, 'Плов')).price, 30000);
    assert.equal((await byName(tokA, 'Кола')).stockQty, 10);

    // Цена группы: клуб поменял — у кафе своя цена не тронута; кафе вернулось к цене группы
    const colaA = await byName(tokA, 'Кола');
    await ok('PUT', `/products/${colaA.id}`, { name: 'Кола', price: 10000, barcode: '4780001', trackStock: true }, tokA);
    assert.equal((await list(tokB)).find((x) => x.barcode === '4780001').price, 9000);
    await ok('PUT', `/products/${colaB[0].id}`, { name: 'Кола', price: 9500, barcode: '4780001', ownPrice: false }, tokB);
    assert.equal((await byName(tokA, 'Кола')).price, 9500, 'цена группы — у всех без своей цены');
    // Новый товар в одном бизнесе — появляется во всех
    await ok('POST', '/products', { name: 'Сок яблочный', price: 7000, ikpu: '02202001001000001' }, tokB);
    const juiceA = await byName(tokA, 'Сок яблочный');
    assert.deepEqual([juiceA.price, juiceA.ikpu, juiceA.stockQty], [7000, '02202001001000001', 0]);
    // Удалили у себя — скрыт только у себя
    await ok('DELETE', `/products/${juiceA.id}`, undefined, tokA);
    assert.equal((await byName(tokB, 'Сок яблочный')).isActive, true);

    // Выключили общий каталог — товары остались у каждого, связь снята
    await ok('PUT', `/groups/${gid}/shares`, { shares: [] }, tokA);
    const after = await byName(tokB, 'Чипсы');
    assert.deepEqual([after.inGroupCatalog, after.price], [false, 5000]);
    await ok('PUT', `/products/${after.id}`, { name: 'Чипсы', price: 6000 }, tokB);
    assert.equal((await byName(tokA, 'Чипсы')).price, 5000, 'без общего каталога цены независимы');
    await ok('DELETE', `/groups/${gid}`, undefined, tokA);
  });

  test('модули: в игровом клубе можно кухню (кафе), а салон и гостиница — отдельным бизнесом; включённое раньше остаётся', async () => {
    const me = await ok('GET', '/auth/me', undefined, owner);
    const base: string[] = me.modules.filter((m: string) => !['salon', 'hotel', 'cafe', 'shop', 'delivery'].includes(m));
    await setModules(base);
    const salon = await api('PUT', '/settings/modules', { modules: [...base, 'salon'] }, owner);
    assert.equal(salon.data.code, 'OWN_BUSINESS');
    assert.match(salon.data.error, /отдельный бизнес/);
    assert.equal((await api('PUT', '/settings/modules', { modules: [...base, 'hotel'] }, owner)).data.code, 'OWN_BUSINESS');
    assert.equal((await api('PUT', '/settings/modules', { modules: [...new Set([...base, 'bar', 'shop'])] }, owner)).data.code, 'OWN_BUSINESS');
    await ok('PUT', '/settings/modules', { modules: [...new Set([...base, 'cafe', 'bar'])] }, owner);
    // Салон, включённый до правила, не выключается сам и не мешает сохранять остальное
    await setModules([...base, 'salon']);
    await ok('PUT', '/settings/modules', { modules: [...new Set([...base, 'salon', 'cafe', 'bar'])] }, owner);
    await setModules(me.modules);
  });

  test('онлайн-оплата по QR и фискальный чек: ключи мерчанта, тестовый провайдер, очередь с повторами', async () => {
    // Без подключения QR в кассе нет
    assert.equal((await ok('GET', '/online-payments/config')).on, false);
    assert.equal((await api('POST', '/online-payments', { amount: 5000 })).data.code, 'ONLINE_OFF');
    assert.equal((await api('GET', '/integrations')).status, 403, 'ключи провайдеров — у владельца и администратора');

    // Payme: ключи сохраняются зашифрованными; сохранить можно и выключенным
    assert.equal((await api('PUT', '/integrations/online', { provider: 'payme', settings: {} }, owner)).data.field, 'settings.merchantId');
    const pm = await ok('PUT', '/integrations/online', { provider: 'payme', settings: { merchantId: 'm-123' }, secrets: { key: 'super-secret-key-1' }, isActive: false }, owner);
    assert.equal(pm.isActive, false);
    assert.equal(pm.secretsSet.key, true);
    assert.match(pm.hookUrl, /\/api\/public\/pay\/payme\/hook\/[A-Za-z0-9_-]{24}$/);
    const stored = (await pool.query(`SELECT secrets FROM integrations WHERE provider = 'payme'`)).rows[0].secrets as string;
    assert.ok(stored.startsWith('v1:') && !stored.includes('super-secret-key-1'), 'в базе ключ только зашифрованный');
    assert.ok(!JSON.stringify(await ok('GET', '/integrations', undefined, owner)).includes('super-secret-key-1'), 'ключ не возвращается');
    // Повторное сохранение без ключа — прежний ключ остаётся
    assert.equal((await ok('PUT', '/integrations/online', { provider: 'payme', settings: { merchantId: 'm-456' }, isActive: false }, owner)).secretsSet.key, true);
    assert.equal((await api('POST', '/public/pay/payme/hook/AAAAAAAAAAAAAAAAAAAAAAAA', {})).status, 404);
    assert.equal((await ok('GET', '/online-payments/config')).on, false);

    // Тестовый провайдер: QR → страница «банка» → оплачено → проводим в продаже
    await ok('PUT', '/integrations/online', { provider: 'test' }, owner);
    assert.deepEqual(await ok('GET', '/online-payments/config'), { on: true, provider: 'test', title: 'Тестовая оплата', test: true });
    const prod = await ok('POST', '/products', { name: 'QR-напиток', price: 12000, ikpu: '02202001001000000', trackStock: false }, owner);
    const sellOnline = (id: number, amount = 12000) =>
      api('POST', '/sales', { items: [{ productId: prod.id, qty: 1 }], settlement: { payments: [{ method: 'online', amount, onlinePaymentId: id }] } });
    const op = await ok('POST', '/online-payments', { amount: 12000, purpose: 'sale', description: 'Бар' });
    assert.equal(op.status, 'pending');
    assert.equal(op.test, true);
    const token = op.payUrl.split('/pay/test/')[1];
    assert.match(token, /^[A-Za-z0-9_-]{24}$/);
    assert.equal((await sellOnline(op.id)).data.code, 'ONLINE_NOT_PAID', 'пока гость не заплатил — провести нельзя');
    const page = await ok('GET', `/public/pay/test/${token}`);
    assert.equal(page.amount, 12000);
    assert.equal(page.status, 'pending');
    await ok('POST', `/public/pay/test/${token}/pay`);
    await ok('POST', `/public/pay/test/${token}/pay`); // повторное нажатие — не ошибка
    assert.equal((await ok('GET', `/online-payments/${op.id}`)).status, 'paid');
    assert.equal((await sellOnline(op.id, 11000)).data.field, 'payments', 'сумма не совпадает');
    assert.equal((await api('POST', `/online-payments/${op.id}/cancel`)).data.code, 'ONLINE_PAID');
    assert.equal((await ok('GET', '/online-payments?state=unused')).some((x: any) => x.id === op.id), true, 'оплачено, но ещё не проведено');
    const sale = (await sellOnline(op.id)).data;
    assert.equal(sale.paymentMethod, 'online');
    assert.equal((await ok('GET', `/online-payments/${op.id}`)).used, true);
    assert.equal((await sellOnline(op.id)).data.code, 'ONLINE_USED', 'одна оплата — один расчёт');
    const payRow = (await pool.query(`SELECT method, amount FROM payments WHERE sale_id = $1`, [sale.id])).rows[0];
    assert.deepEqual({ method: payRow.method, amount: Number(payRow.amount) }, { method: 'online', amount: 12000 });
    // Гость отказался; чужую заявку кассир по ссылке не проведёт
    const op2 = await ok('POST', '/online-payments', { amount: 5000 });
    await ok('POST', `/public/pay/test/${op2.payUrl.split('/pay/test/')[1]}/decline`);
    assert.equal((await ok('GET', `/online-payments/${op2.id}`)).status, 'cancelled');
    assert.equal((await api('POST', '/online-payments', { amount: 500 })).data.field, 'amount');
    // Удалили чек — оплату надо вернуть гостю: заявка снова в «не проведённых»
    await ok('DELETE', `/sales/${sale.id}`, { reason: 'Ошибка' }, admin);
    assert.equal((await ok('GET', '/online-payments?state=unused')).find((x: any) => x.id === op.id)?.voided, true);

    // Фискальный чек: тестовая касса, ИКПУ — 17 цифр
    const pay = await import('./core/payments/index.js');
    assert.equal((await api('PUT', '/integrations/fiscal', { provider: 'test', settings: { serviceIkpu: '123' } }, owner)).data.field, 'settings.serviceIkpu');
    const ikpu = { serviceIkpu: '10305001001000000', goodsIkpu: '02202001001000099' };
    await ok('PUT', '/integrations/fiscal', { provider: 'test', settings: ikpu }, owner);
    const plain = await ok('POST', '/products', { name: 'Без ИКПУ', price: 3000, trackStock: false }, owner);
    const s2 = await ok('POST', '/sales', { items: [{ productId: prod.id, qty: 2 }, { productId: plain.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 20000 }, { method: 'card', amount: 7000 }] } });
    await pay.processFiscalQueue();
    let receipts = await ok('GET', '/fiscal/receipts', undefined, owner);
    const r2 = receipts.find((r: any) => r.saleId === s2.id && r.kind === 'sale');
    assert.equal(r2.status, 'done');
    assert.match(r2.fiscalSign, /^TEST-/);
    assert.deepEqual([r2.total, r2.cash, r2.cashless], [27000, 20000, 7000]);
    const lines = (await pool.query('SELECT lines FROM fiscal_receipts WHERE id = $1', [r2.id])).rows[0].lines;
    assert.deepEqual(lines.map((l: any) => [l.name, l.ikpu, l.qty, l.amount]), [['QR-напиток', '02202001001000000', 2, 24000], ['Без ИКПУ', '02202001001000099', 1, 3000]]);
    // Время клуба — одной строкой с ИКПУ услуг
    const st = await rpc(owner).club.stations.save({ name: 'Чек-точка', hourlyRate: 60000 });
    const ses = await rpc().club.sessions.start({ stationId: st.id });
    await age(ses.id, 30);
    await rpc().club.sessions.close({ id: ses.id, payRest: 'card' });
    await pay.processFiscalQueue();
    const rs = (await ok('GET', '/fiscal/receipts', undefined, owner)).find((r: any) => r.ref?.type === 'session' && r.ref.id === ses.id);
    assert.equal(rs.status, 'done');
    assert.equal((await pool.query('SELECT lines FROM fiscal_receipts WHERE id = $1', [rs.id])).rows[0].lines[0].ikpu, '10305001001000000');

    // Касса не отвечает: чек ждёт повтора, оплата проведена
    await ok('PUT', '/integrations/fiscal', { provider: 'test', settings: { ...ikpu, simulate: 'fail' } }, owner);
    const s3 = await ok('POST', '/sales', { items: [{ productId: plain.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 3000 }] } });
    await pay.processFiscalQueue();
    let r3 = (await ok('GET', '/fiscal/receipts?status=pending', undefined, owner)).find((r: any) => r.saleId === s3.id);
    assert.equal(r3.attempts, 1);
    assert.match(r3.error, /не отвечает/);
    assert.ok(new Date(r3.nextTryAt).getTime() > Date.now(), 'следующая попытка — позже');
    assert.equal((await ok('GET', '/fiscal/summary', undefined, owner)).pending >= 1, true);
    await ok('PUT', '/integrations/fiscal', { provider: 'test', settings: ikpu }, owner);
    r3 = await ok('POST', `/fiscal/receipts/${r3.id}/retry`, {}, owner);
    assert.equal(r3.status, 'done');
    assert.equal((await api('POST', `/fiscal/receipts/${r3.id}/retry`, {}, owner)).data.code, 'NOT_RETRYABLE');

    // Возврат части товара — чек возврата по возвращённой позиции; удаление пробитого чека — отмена
    const item = (await pool.query('SELECT id FROM sale_items WHERE sale_id = $1 AND product_id = $2', [s2.id, prod.id])).rows[0].id;
    await ok('POST', `/sales/${s2.id}/returns`, { items: [{ saleItemId: item, qty: 1, restock: true }], method: 'card', reason: 'Не тот вкус' }, admin);
    const s4 = await ok('POST', '/sales', { items: [{ productId: plain.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 3000 }] } });
    await pay.processFiscalQueue();
    await ok('DELETE', `/sales/${s4.id}`, { reason: 'Ошибка' }, admin);
    // Удалили до отправки — чек не уходит
    const s5 = await ok('POST', '/sales', { items: [{ productId: plain.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 3000 }] } });
    await ok('DELETE', `/sales/${s5.id}`, { reason: 'Ошибка' }, admin);
    await pay.processFiscalQueue();
    receipts = await ok('GET', '/fiscal/receipts', undefined, owner);
    const ret = receipts.find((r: any) => r.saleId === s2.id && r.kind === 'refund');
    assert.deepEqual([ret.status, ret.total, ret.cash, ret.cashless], ['done', 12000, 0, 12000]);
    const refundLines = (await pool.query('SELECT lines FROM fiscal_receipts WHERE id = $1', [ret.id])).rows[0].lines;
    assert.deepEqual(refundLines.map((l: any) => [l.ikpu, l.qty, l.amount]), [['02202001001000000', 1, 12000]]);
    assert.equal(receipts.find((r: any) => r.saleId === s4.id && r.kind === 'refund')?.status, 'done');
    assert.equal(receipts.find((r: any) => r.saleId === s5.id && r.kind === 'sale')?.status, 'cancelled');
    assert.equal(receipts.some((r: any) => r.saleId === s5.id && r.kind === 'refund'), false);
    // Погашение долга: долговая часть в чек продажи не входит — чек на неё пробивается, когда клиент платит
    await setModules([...(await ok('GET', '/auth/me', undefined, owner)).modules, 'debts']);
    const debtor = { customerName: 'Чек Должник', phone: '+998901119900' };
    await ok('POST', '/sales', { items: [{ productId: plain.id, qty: 2 }], settlement: { payments: [{ method: 'cash', amount: 1000 }], debt: debtor } }, admin);
    await ok('POST', '/sales', { items: [{ productId: plain.id, qty: 1 }], settlement: { payments: [], debt: debtor } }, admin);
    await pay.processFiscalQueue();
    const debtorId = (await pool.query(`SELECT id FROM customers WHERE business_id = 1 AND phone = '+998901119900'`)).rows[0].id as number;
    const debtReceipts = async () => (await ok('GET', '/fiscal/receipts', undefined, owner)).filter((r: any) => r.source === 'debt' || r.title === 'Отмена погашения долга');
    const debtPayments = async () =>
      (await pool.query(`SELECT p.id, p.amount FROM payments p JOIN debts d ON d.id = p.debt_id WHERE p.source = 'debt' AND d.customer_id = $1 AND p.voided_at IS NULL ORDER BY p.id`, [debtorId])).rows;
    assert.equal((await debtReceipts()).length, 0, 'пока клиент не платил, чека на долг нет');
    // Одно погашение закрыло первый долг и часть второго — чек один, на всю сумму
    await ok('POST', `/debts/customers/${debtorId}/pay`, { amount: 6000, method: 'cash' }, admin);
    let dp = await debtPayments();
    assert.deepEqual(dp.map((x: any) => Number(x.amount)), [5000, 1000]);
    let dr = await debtReceipts();
    assert.deepEqual([dr.length, dr[0].status, dr[0].title, dr[0].total, dr[0].cash], [1, 'pending', 'Погашение долга', 6000, 6000]);
    // Часть отменили до отправки — чек уменьшается, а не уходит с лишними деньгами
    await ok('POST', `/debts/payments/${dp[1].id}/void`, { reason: 'Ошиблись суммой' }, admin);
    await pay.processFiscalQueue();
    dr = await debtReceipts();
    assert.deepEqual([dr.length, dr[0].status, dr[0].total, dr[0].cash, dr[0].cashless], [1, 'done', 5000, 5000, 0]);
    const debtLine = (await pool.query('SELECT lines FROM fiscal_receipts WHERE id = $1', [dr[0].id])).rows[0].lines[0];
    assert.deepEqual([debtLine.name, debtLine.ikpu, debtLine.amount], ['Погашение долга', '10305001001000000', 5000]);
    // Отменили уже пробитое погашение — чек возврата на ту же сумму
    await ok('POST', `/debts/payments/${dp[0].id}/void`, { reason: 'Вернули деньги' }, admin);
    await pay.processFiscalQueue();
    dr = await debtReceipts();
    const debtRefund = dr.find((r: any) => r.kind === 'refund');
    assert.deepEqual([dr.length, debtRefund.status, debtRefund.total, debtRefund.cash], [2, 'done', 5000, 5000]);
    // Погашение отменили целиком до отправки — чек не уходит
    await ok('POST', `/debts/customers/${debtorId}/pay`, { amount: 3000, method: 'card' }, admin);
    dp = await debtPayments();
    for (const x of dp) await ok('POST', `/debts/payments/${x.id}/void`, { reason: 'Не та карта' }, admin);
    await pay.processFiscalQueue();
    dr = await debtReceipts();
    assert.deepEqual(dr.map((r: any) => r.status).sort(), ['cancelled', 'done', 'done']);

    // Кассир видеть очередь чеков не может
    assert.equal((await api('GET', '/fiscal/receipts')).status, 403);

    // Отключили — касса снова без QR и без чеков
    await ok('DELETE', '/integrations/online', undefined, owner);
    await ok('DELETE', '/integrations/fiscal', undefined, owner);
    assert.equal((await ok('GET', '/online-payments/config')).on, false);
    const before = Number((await pool.query('SELECT COUNT(*) FROM fiscal_receipts')).rows[0].count);
    await ok('POST', '/sales', { items: [{ productId: plain.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 3000 }] } });
    assert.equal(Number((await pool.query('SELECT COUNT(*) FROM fiscal_receipts')).rows[0].count), before);
    const list = await ok('GET', '/products', undefined, owner);
    assert.equal(list.find((x: { id: number; ikpu: string }) => x.id === prod.id).ikpu, '02202001001000000');
  });

  test('Payme и Click: уведомления провайдеров — проверка, создание, проведение, отмена, подпись, повторы', async () => {
    const raw = async (path: string, init: RequestInit) => {
      const res = await fetch(base + path, init);
      return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
    };

    /* ---------- Payme Merchant API ---------- */
    const pm = await ok('PUT', '/integrations/online', { provider: 'payme', settings: { merchantId: 'm-777', accountField: 'order_id' }, secrets: { key: 'payme-key-1', testKey: 'payme-test-1' } }, owner);
    assert.equal(pm.isActive, true);
    const pmHook = new URL(pm.hookUrl).pathname.replace(/^\/api/, '');
    const rpc = (method: string, params: object, key: string | null = 'payme-key-1') =>
      raw(pmHook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Basic ' + Buffer.from(`Paycom:${key}`).toString('base64') } : {}) },
        body: JSON.stringify({ jsonrpc: '2.0', id: 42, method, params }),
      });
    const order = await ok('POST', '/online-payments', { amount: 15000, description: 'Payme-проверка' });
    assert.match(order.payUrl, /^https:\/\/checkout\.paycom\.uz\//);
    assert.equal(Buffer.from(order.payUrl.split('/').pop(), 'base64').toString(), `m=m-777;ac.order_id=${order.id};a=1500000`);
    const acc = { order_id: String(order.id) };

    // Без ключа и с чужим ключом — отказ; ответ всегда HTTP 200, ошибка — в поле error
    let r = await rpc('CheckPerformTransaction', { amount: 1500000, account: acc }, null);
    assert.deepEqual([r.status, r.data.error.code, r.data.id], [200, -32504, 42]);
    assert.equal((await rpc('CheckPerformTransaction', { amount: 1500000, account: acc }, 'wrong')).data.error.code, -32504);
    assert.equal((await rpc('NoSuchMethod', {})).data.error.code, -32601);
    // Ключ песочницы тоже принимается
    assert.deepEqual((await rpc('CheckPerformTransaction', { amount: 1500000, account: acc }, 'payme-test-1')).data.result, { allow: true });
    assert.equal((await rpc('CheckPerformTransaction', { amount: 1400000, account: acc })).data.error.code, -31001, 'сумма не та');
    assert.equal((await rpc('CheckPerformTransaction', { amount: 1500000, account: { order_id: '999999' } })).data.error.code, -31050);

    const t0 = Date.now();
    r = await rpc('CreateTransaction', { id: 'pm-tx-1', time: t0, amount: 1500000, account: acc });
    assert.deepEqual([r.data.result.state, r.data.result.transaction], [1, String(order.id)]);
    const created = r.data.result.create_time;
    // Повтор того же — тот же ответ; другая транзакция по этой заявке — нельзя
    assert.equal((await rpc('CreateTransaction', { id: 'pm-tx-1', time: t0, amount: 1500000, account: acc })).data.result.create_time, created);
    assert.equal((await rpc('CreateTransaction', { id: 'pm-tx-2', time: t0, amount: 1500000, account: acc })).data.error.code, -31052);
    assert.equal((await rpc('CheckPerformTransaction', { amount: 1500000, account: acc })).data.error.code, -31052);
    assert.deepEqual((await rpc('CheckTransaction', { id: 'pm-tx-1' })).data.result, { create_time: created, perform_time: 0, cancel_time: 0, transaction: String(order.id), state: 1, reason: null });

    r = await rpc('PerformTransaction', { id: 'pm-tx-1' });
    assert.equal(r.data.result.state, 2);
    const performed = r.data.result.perform_time;
    assert.equal((await rpc('PerformTransaction', { id: 'pm-tx-1' })).data.result.perform_time, performed, 'повтор проведения — тот же ответ');
    assert.equal((await ok('GET', `/online-payments/${order.id}`)).status, 'paid');
    // Проведённую оплату Payme отменить не может — возврат клуб делает сам
    assert.equal((await rpc('CancelTransaction', { id: 'pm-tx-1', reason: 5 })).data.error.code, -31007);
    assert.equal((await rpc('PerformTransaction', { id: 'nope' })).data.error.code, -31003);
    // Оплаченную заявку второй раз не оплатить
    assert.equal((await rpc('CheckPerformTransaction', { amount: 1500000, account: acc })).data.error.code, -31051);

    // Отмена до проведения
    const order2 = await ok('POST', '/online-payments', { amount: 5000 });
    await rpc('CreateTransaction', { id: 'pm-tx-3', time: Date.now(), amount: 500000, account: { order_id: String(order2.id) } });
    r = await rpc('CancelTransaction', { id: 'pm-tx-3', reason: 3 });
    assert.equal(r.data.result.state, -1);
    assert.equal((await rpc('CancelTransaction', { id: 'pm-tx-3', reason: 3 })).data.result.cancel_time, r.data.result.cancel_time);
    assert.equal((await rpc('PerformTransaction', { id: 'pm-tx-3' })).data.error.code, -31008);
    assert.equal((await ok('GET', `/online-payments/${order2.id}`)).status, 'cancelled');
    assert.equal((await rpc('CheckTransaction', { id: 'pm-tx-3' })).data.result.reason, 3);

    // Сверка за период
    const st = await rpc('GetStatement', { from: t0 - 1000, to: Date.now() + 1000 });
    assert.deepEqual(st.data.result.transactions.map((x: any) => [x.id, x.amount, x.state, x.account.order_id]), [['pm-tx-1', 1500000, 2, String(order.id)], ['pm-tx-3', 500000, -1, String(order2.id)]]);
    // Уведомления от имени чужого бизнеса по нашему адресу не пройдут: ключ свой у каждого бизнеса
    assert.equal((await raw('/public/pay/payme/hook/AAAAAAAAAAAAAAAAAAAAAAAA', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 404);

    /* ---------- Click Shop API ---------- */
    const ck = await ok('PUT', '/integrations/online', { provider: 'click', settings: { serviceId: '1001', merchantId: '2002' }, secrets: { secretKey: 'click-secret-1' } }, owner);
    const ckHook = new URL(ck.hookUrl).pathname.replace(/^\/api/, '');
    const md5 = (x: string) => createHash('md5').update(x).digest('hex');
    const corder = await ok('POST', '/online-payments', { amount: 20000, description: 'Click-проверка' });
    assert.match(corder.payUrl, new RegExp(`^https://my\\.click\\.uz/services/pay\\?service_id=1001&merchant_id=2002&amount=20000&transaction_param=${corder.id}$`));
    const click = (f: Record<string, string>, secret = 'click-secret-1') => {
      const fields: Record<string, string> = { click_trans_id: '5551', service_id: '1001', click_paydoc_id: '9001', merchant_trans_id: String(corder.id), amount: '20000.00', error: '0', error_note: 'Success', sign_time: '2026-11-17 08:00:00', ...f };
      const signed = [fields.click_trans_id, fields.service_id, secret, fields.merchant_trans_id, ...(fields.action === '1' ? [fields.merchant_prepare_id] : []), fields.amount, fields.action, fields.sign_time].join('');
      return raw(ckHook, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ sign_string: md5(signed), ...fields }).toString() });
    };
    assert.equal((await click({ action: '0' }, 'wrong-secret')).data.error, -1, 'подпись не сходится');
    assert.equal((await click({ action: '0', amount: '19000.00' })).data.error, -2);
    assert.equal((await click({ action: '0', merchant_trans_id: '999999' })).data.error, -5);
    assert.equal((await click({ action: '7' })).data.error, -3);
    assert.equal((await click({ action: '0', service_id: '1002' })).data.error, -8, 'чужой сервис');
    r = await click({ action: '0' });
    assert.deepEqual([r.data.error, r.data.merchant_prepare_id, r.data.click_trans_id], [0, corder.id, 5551]);
    // Завершение с чужой подготовкой — нет такой транзакции
    assert.equal((await click({ action: '1', merchant_prepare_id: String(corder.id), click_trans_id: '5552' })).data.error, -6);
    r = await click({ action: '1', merchant_prepare_id: String(corder.id) });
    assert.deepEqual([r.data.error, r.data.merchant_confirm_id], [0, corder.id]);
    assert.equal((await ok('GET', `/online-payments/${corder.id}`)).status, 'paid');
    assert.equal((await click({ action: '1', merchant_prepare_id: String(corder.id) })).data.error, -4, 'повтор завершения — «уже оплачено»');
    assert.equal((await click({ action: '0' })).data.error, -4);

    // Click сообщил, что списать не удалось — заявка отменена
    const corder2 = await ok('POST', '/online-payments', { amount: 7000 });
    await click({ action: '0', click_trans_id: '6661', merchant_trans_id: String(corder2.id), amount: '7000' });
    r = await click({ action: '1', click_trans_id: '6661', merchant_trans_id: String(corder2.id), merchant_prepare_id: String(corder2.id), amount: '7000', error: '-5017', error_note: 'Недостаточно средств' });
    assert.equal(r.data.error, -9);
    assert.equal((await ok('GET', `/online-payments/${corder2.id}`)).status, 'cancelled');
    await ok('DELETE', '/integrations/online', undefined, owner);
  });

  test('ПК-зал: приложение подключается кодом из CRM, присылает компьютеры, статусы и сессии без дублей; выручка — в отчёте за период', { skip: nearMidnight }, async () => {
    const appCall = async (method: string, path: string, body?: unknown, key?: string) => {
      const res = await fetch(base + '/club-app' + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(key ? { 'X-App-Key': key } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
    };
    // ПК-зал — модуль: пока выключен, адреса сайта для зала не работают
    const mods0 = (await pool.query('SELECT modules FROM business_settings WHERE business_id = 1')).rows[0].modules as string[];
    await setModules(mods0.filter((m) => m !== 'pchall'));
    assert.equal((await api('GET', '/pc-hall', undefined, owner)).data.code, 'MODULE_OFF');
    await setModules([...mods0, 'pchall']);
    assert.equal((await api('POST', '/pc-hall/apps', { name: 'Зал' })).status, 403, 'подключает владелец или администратор');
    const created = await ok('POST', '/pc-hall/apps', { name: 'ПК-зал Tillo' }, owner);
    assert.match(created.code, /^\d{6}$/);
    const wrong = String((Number(created.code) + 1) % 1_000_000).padStart(6, '0');
    assert.equal((await appCall('POST', '/pair', { code: wrong })).data.code, 'BAD_CODE');
    // У кассы нет вошедшего сотрудника — экраны бизнеса всё равно узнают о подключении, статусах и сессиях (тема pc-hall)
    const liveLib = await import('./core/live/index.js');
    const liveTopics: string[] = [];
    const liveSub = liveLib.subscribe(1, undefined, (ev) => liveTopics.push(...ev.topics));
    const settle = async () => {
      await new Promise((r) => setTimeout(r, 300));
      return liveTopics.splice(0);
    };
    const paired = (await appCall('POST', '/pair', { code: created.code, version: '0.1.0', machine: 'ADMIN-PC' })).data;
    assert.ok((await settle()).includes('pc-hall'), 'подключение кассы');
    assert.ok(typeof paired.key === 'string' && paired.key.length >= 40);
    assert.equal(paired.app.name, 'ПК-зал Tillo');
    assert.equal((await appCall('POST', '/pair', { code: created.code })).data.code, 'BAD_CODE', 'код одноразовый');
    const key = paired.key as string;
    const stored = (await pool.query('SELECT token_hash FROM club_apps WHERE id = $1', [created.id])).rows[0].token_hash as string;
    assert.ok(stored.length === 64 && stored !== key, 'в базе — только хеш ключа');
    assert.equal((await appCall('GET', '/me')).status, 401);
    assert.equal((await appCall('GET', '/me', undefined, key)).data.app.name, 'ПК-зал Tillo');
    // Модуль выключили — касса получает «модуль выключен», ключ не отзывается; включили — работает дальше
    await setModules(mods0.filter((m) => m !== 'pchall'));
    const off = await appCall('GET', '/me', undefined, key);
    assert.deepEqual([off.status, off.data.code], [403, 'MODULE_OFF']);
    await setModules([...mods0, 'pchall']);
    assert.equal((await appCall('GET', '/me', undefined, key)).status, 200);

    // Компьютеры: список целиком; убранный из приложения пропадает из CRM
    assert.equal((await appCall('PUT', '/pcs', { pcs: [{ extId: 'pc-1', name: 'ПК 1', zone: 'VIP', specs: 'RTX 4070' }, { extId: 'pc-2', name: 'ПК 2' }, { extId: 'pc-3', name: 'ПК 3' }] }, key)).data.pcs, 3);
    assert.equal((await appCall('PUT', '/pcs', { pcs: [{ extId: 'pc-1', name: 'ПК 1', zone: 'VIP', specs: 'RTX 4070' }, { extId: 'pc-2', name: 'ПК 2' }] }, key)).data.pcs, 2);
    await settle();
    await appCall('POST', '/heartbeat', { version: '0.1.1', pcs: [{ extId: 'pc-1', status: 'busy' }, { extId: 'pc-2', status: 'free' }] }, key);
    assert.ok((await settle()).includes('pc-hall'), 'статусы компьютеров поменялись');
    await appCall('POST', '/heartbeat', { version: '0.1.1', pcs: [{ extId: 'pc-1', status: 'busy' }, { extId: 'pc-2', status: 'free' }] }, key);
    assert.deepEqual(await settle(), [], 'тот же статус — без события');
    let hall = await ok('GET', '/pc-hall', undefined, owner);
    const app = hall.apps.find((a: any) => a.id === created.id);
    assert.deepEqual([app.status, app.online, app.version, app.machine], ['active', true, '0.1.1', 'ADMIN-PC']);
    assert.deepEqual(hall.pcs.map((p: any) => [p.name, p.status]), [['ПК 2', 'free'], ['ПК 1', 'busy']]);

    // Сессии: принятые, повторы, отклонённые с причиной
    const before = await ok('GET', '/reports?period=today', undefined, owner);
    const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
    const s1 = { extId: 'S-1', pcExtId: 'pc-1', startedAt: iso(60), endedAt: iso(5), minutes: 55, amount: 22000, discount: 2000, cash: 12000, card: 10000, operator: 'Кассир ПК', tariff: 'VIP час' };
    const s2 = { extId: 'S-2', pcExtId: 'pc-2', startedAt: iso(30), endedAt: iso(1), minutes: 29, amount: 15000, other: 15000, customerName: 'Гость ПК' };
    const bad = { extId: 'S-3', startedAt: iso(10), endedAt: iso(0), minutes: 10, amount: 5000, cash: 1000 };
    const future = { extId: 'S-5', startedAt: iso(0), endedAt: iso(-60), minutes: 60, amount: 5000, cash: 5000 };
    const up = (await appCall('POST', '/sessions', { sessions: [s1, s2, bad, { extId: 'S-4', minutes: 'x' }, future, s1] }, key)).data;
    assert.deepEqual(up.accepted, ['S-1', 'S-2']);
    assert.ok((await settle()).includes('pc-hall'), 'сессии кассы');
    liveSub.unsubscribe();
    assert.deepEqual(up.duplicates, ['S-1']);
    assert.deepEqual(up.rejected.map((r: any) => r.extId), ['S-3', 'S-4', 'S-5']);
    assert.match(up.rejected[0].error, /не равны сумме/);
    assert.deepEqual((await appCall('POST', '/sessions', { sessions: [s1] }, key)).data.duplicates, ['S-1'], 'повторная пачка ничего не дублирует');
    assert.equal(Number((await pool.query(`SELECT COUNT(*) FROM pc_sessions WHERE ext_id IN ('S-1', 'S-2')`)).rows[0].count), 2);

    // Отчёт за период: выручка ПК-зала и деньги по каналам; смена сайта — без них
    const after = await ok('GET', '/reports?period=today', undefined, owner);
    assert.equal(after.kpi.revenue - before.kpi.revenue, 37000);
    assert.equal(after.directions.pcRevenue - (before.directions.pcRevenue ?? 0), 37000);
    assert.equal(after.cash.pcHall - before.cash.pcHall, 12000);
    assert.equal(after.card.pcHall - before.card.pcHall, 10000);
    assert.equal(after.cash.totalIn - before.cash.totalIn, 12000);
    assert.equal((await ok('GET', '/reports?shift=current', undefined, owner)).cash.pcHall, 0);
    const list = await ok('GET', '/pc-hall/sessions', undefined, owner);
    const row = list.find((x: any) => x.extId === 'S-1');
    assert.deepEqual([row.pcName, row.minutes, row.amount, row.operator], ['ПК 1', 55, 22000, 'Кассир ПК']);
    assert.equal((await api('GET', '/pc-hall/sessions')).status, 403);
    hall = await ok('GET', '/pc-hall', undefined, owner);
    assert.ok(hall.today.revenue >= 37000);

    // Баланс гостя: пополнение — деньги и выручка сразу; часть сессии с баланса второй раз в выручку не идёт
    const rep0 = await ok('GET', '/reports?period=today', undefined, owner);
    const t1 = { extId: 'T-1', guestExtId: 'g-1', guestName: 'Азиз', guestPhone: '+998901230001', amount: 50000, bonus: 5000, cash: 30000, card: 20000, at: iso(30), balanceAfter: 55000, operator: 'Кассир ПК' };
    const tBad = { extId: 'T-2', guestExtId: 'g-1', amount: 10000, cash: 1000, at: iso(20) };
    const tu = (await appCall('POST', '/topups', { topups: [t1, tBad, { extId: 'T-3' }, t1] }, key)).data;
    assert.deepEqual([tu.accepted, tu.duplicates, tu.rejected.map((r: any) => r.extId)], [['T-1'], ['T-1'], ['T-2', 'T-3']]);
    const s6 = { extId: 'S-6', pcExtId: 'pc-1', startedAt: iso(25), endedAt: iso(2), minutes: 23, amount: 20000, cash: 5000, balance: 15000, guestExtId: 'g-1', balanceAfter: 40000, customerName: 'Азиз' };
    const noGuest = { extId: 'S-7', startedAt: iso(25), endedAt: iso(2), minutes: 23, amount: 5000, balance: 5000 };
    const up2 = (await appCall('POST', '/sessions', { sessions: [s6, noGuest] }, key)).data;
    assert.deepEqual(up2.accepted, ['S-6']);
    assert.match(up2.rejected[0].error, /без гостя/);
    // Старое событие, пришедшее позже (приложение было без интернета), баланс не перезаписывает
    await appCall('POST', '/topups', { topups: [{ extId: 'T-4', guestExtId: 'g-1', amount: 1000, cash: 1000, at: iso(40), balanceAfter: 1000 }] }, key);
    assert.equal(Number((await pool.query(`SELECT balance FROM pc_guests WHERE ext_id = 'g-1'`)).rows[0].balance), 40000);
    // Возврат остатка гостю — деньги из кассы приложения; бонуса у возврата не бывает
    assert.match((await appCall('POST', '/topups', { topups: [{ extId: 'T-9', kind: 'refund', guestExtId: 'g-1', amount: 1000, bonus: 1, cash: 1000, at: iso(1) }] }, key)).data.rejected[0].error, /бонуса/);
    await appCall('POST', '/topups', { topups: [{ extId: 'T-5', kind: 'refund', guestExtId: 'g-1', amount: 10000, cash: 10000, at: iso(1), balanceAfter: 30000 }] }, key);
    const rep1 = await ok('GET', '/reports?period=today', undefined, owner);
    assert.equal(rep1.directions.pcRevenue - rep0.directions.pcRevenue, 50000 + 1000 - 10000 + (20000 - 15000));
    assert.equal(rep1.cash.pcHall - rep0.cash.pcHall, 30000 + 1000 - 10000 + 5000);
    assert.equal(rep1.card.pcHall - rep0.card.pcHall, 20000);
    hall = await ok('GET', '/pc-hall', undefined, owner);
    assert.deepEqual(hall.balances, { guests: 1, total: 30000 });
    assert.equal(hall.today.topups, 41000);
    assert.deepEqual((await ok('GET', '/pc-hall/guests', undefined, owner)).map((g: any) => [g.name, g.phone, g.balance]), [['Азиз', '+998901230001', 30000]]);
    const tops = await ok('GET', '/pc-hall/topups', undefined, owner);
    assert.deepEqual(tops.map((x: any) => [x.extId, x.kind, x.amount]), [['T-5', 'refund', 10000], ['T-1', 'topup', 50000], ['T-4', 'topup', 1000]]);
    assert.equal((await ok('GET', '/pc-hall/sessions', undefined, owner)).find((x: any) => x.extId === 'S-6').balance, 15000);
    assert.equal((await api('GET', '/pc-hall/topups')).status, 403);
    // Сданная смена кассы приложения: на сайте — кто сдал, сколько должно быть и расхождение; повтор не дублирует
    const sh = { extId: 'SH-1', openedAt: iso(300), closedAt: iso(5), openedBy: 'Дильшод', closedBy: 'Дильшод', cashStart: 100000, cashExpected: 180000, cashCounted: 175000, discrepancy: -5000, cashNet: 80000, cardNet: 20000, sessions: 7, topups: 50000, note: 'не хватает 5 000' };
    const shOut = (await appCall('POST', '/shifts', { shifts: [sh, { ...sh, extId: 'SH-2', closedAt: iso(-60) }, { extId: 'SH-3' }, sh] }, key)).data;
    assert.deepEqual(shOut.accepted, ['SH-1']);
    assert.deepEqual(shOut.duplicates, ['SH-1']);
    assert.deepEqual(shOut.rejected.map((r: any) => r.extId), ['SH-2', 'SH-3']);
    assert.match(shOut.rejected[0].error, /из будущего/);
    const withShifts = await ok('GET', '/pc-hall', undefined, owner);
    assert.deepEqual(withShifts.shifts.map((x: any) => [x.closedBy, x.cashExpected, x.cashCounted, x.discrepancy, x.sessions]), [['Дильшод', 180000, 175000, -5000, 7]]);
    // Цены зала: пока прайса на сайте нет, касса ведёт их сама и сообщает сайту — владелец берёт их за основу
    assert.equal((await appCall('GET', '/prices', undefined, key)).data.code, 'NO_PRICES');
    const localPrices = { tariffs: [{ zone: '', hourlyRate: 12000, bands: [] }], packages: [{ name: '3 часа', zone: '', minutes: 180, untilMinute: null, price: 30000, saleFrom: null, saleTo: null }] };
    assert.equal((await appCall('POST', '/heartbeat', { pcs: [], prices: localPrices }, key)).data.pricesVersion, 0);
    let pv = await ok('GET', '/pc-hall/prices', undefined, owner);
    assert.deepEqual([pv.prices, pv.reported, pv.zones], [null, localPrices, ['VIP']]);
    assert.equal((await api('PUT', '/pc-hall/prices', localPrices)).status, 403, 'цены задаёт владелец или администратор');
    // Без общего тарифа, с повтором зоны или с пакетом без длительности — не сохраняется
    assert.equal((await api('PUT', '/pc-hall/prices', { tariffs: [{ zone: 'VIP', hourlyRate: 20000 }] }, owner)).status, 400);
    assert.equal((await api('PUT', '/pc-hall/prices', { tariffs: [{ zone: '', hourlyRate: 1 }, { zone: 'vip', hourlyRate: 2 }, { zone: 'VIP', hourlyRate: 3 }] }, owner)).status, 400);
    assert.equal((await api('PUT', '/pc-hall/prices', { tariffs: [{ zone: '', hourlyRate: 1 }], packages: [{ name: 'Ночь', price: 1 }] }, owner)).status, 400);
    pv = await ok('PUT', '/pc-hall/prices', { tariffs: [{ zone: '', hourlyRate: 15000 }, { zone: 'VIP', hourlyRate: 20000, bands: [{ from: 1320, to: 480, hourlyRate: 16000 }] }], packages: [{ name: 'Ночь', untilMinute: 480, price: 40000, saleFrom: 1320, saleTo: 120 }] }, owner);
    assert.equal(pv.prices.version, 1);
    const nightKey = pv.prices.packages[0].key as string;
    assert.match(nightKey, /^[0-9a-f-]{36}$/, 'пакету — постоянный номер');
    // Касса узнаёт о новом прайсе из heartbeat и забирает его
    assert.equal((await appCall('POST', '/heartbeat', { pcs: [] }, key)).data.pricesVersion, 1);
    let appP = (await appCall('GET', '/prices', undefined, key)).data;
    assert.deepEqual([appP.version, appP.tariffs.length, appP.packages[0].key, appP.packages[0].zone, appP.packages[0].minutes], [1, 2, nightKey, '', null]);
    assert.equal((await appCall('GET', '/prices')).status, 401);
    // Изменённый пакет сохраняет номер — касса поймёт, что это тот же пакет
    pv = await ok('PUT', '/pc-hall/prices', { tariffs: pv.prices.tariffs, packages: [{ ...pv.prices.packages[0], price: 45000 }, { name: '5 часов', minutes: 300, price: 50000 }] }, owner);
    appP = (await appCall('GET', '/prices', undefined, key)).data;
    assert.deepEqual(appP.packages.map((p: any) => [p.key === nightKey, p.price]), [[true, 45000], [false, 50000]]);
    assert.equal(appP.version, 2);
    // Дни недели промежутка: сохраняются и доходят до кассы; день вне 0…6 — отказ
    assert.equal((await api('PUT', '/pc-hall/prices', { tariffs: [{ zone: '', hourlyRate: 15000, bands: [{ from: 1080, to: 1380, hourlyRate: 20000, days: [7] }] }], packages: [] }, owner)).status, 400);
    await ok('PUT', '/pc-hall/prices', { tariffs: [{ zone: '', hourlyRate: 15000, bands: [{ from: 1080, to: 1380, hourlyRate: 20000, days: [5, 6, 0] }] }], packages: pv.prices.packages }, owner);
    appP = (await appCall('GET', '/prices', undefined, key)).data;
    assert.deepEqual(appP.tariffs[0].bands[0].days, [5, 6, 0]);
    assert.equal(appP.version, 3);
    // Бар в кассе зала: каталог с сайта, продажи кассы — обычные продажи бара со списанием склада
    const cola = await ok('POST', '/products', { name: 'Кола 0,5', price: 8000, costPrice: 5000, trackStock: true, stockQty: 10 }, owner);
    const chips = await ok('POST', '/products', { name: 'Чипсы', price: 12000, costPrice: 7000, trackStock: true, stockQty: 1 }, owner);
    const hb1 = (await appCall('POST', '/heartbeat', { pcs: [] }, key)).data.productsHash;
    assert.match(hb1, /^[0-9a-f]{32}$/);
    const cat = (await appCall('GET', '/products', undefined, key)).data.products;
    assert.deepEqual(cat.filter((x: any) => [cola.id, chips.id].includes(x.id)).map((x: any) => [x.name, x.price, x.trackStock, x.stock]), [['Кола 0,5', 8000, true, 10], ['Чипсы', 12000, true, 1]]);
    assert.equal((await appCall('GET', '/products')).status, 401);
    const barRep0 = await ok('GET', '/reports?period=today', undefined, owner);
    // Две колы и две пачки чипсов (на сайте пачка одна — касса продала, значит продано: склад уходит в минус).
    // 20 000 — наличными, 20 000 — с баланса гостя (эти деньги уже пришли пополнением)
    const bs = { extId: 'B-1', at: iso(3), operator: 'Дильшод', pcName: 'ПК 1', guestExtId: 'g-1', guestName: 'Азиз', items: [{ productId: cola.id, name: 'Кола 0,5', price: 8000, qty: 2 }, { productId: chips.id, name: 'Чипсы', price: 12000, qty: 2 }], total: 40000, cash: 20000, balance: 20000 };
    const barOut = (await appCall('POST', '/bar-sales', { sales: [bs, { ...bs, extId: 'B-2', cash: 1 }, { ...bs, extId: 'B-3', items: [{ productId: 999999, name: 'Пропавший', price: 40000, qty: 1 }] }, bs] }, key)).data;
    assert.deepEqual(barOut.accepted, ['B-1']);
    assert.deepEqual(barOut.duplicates, ['B-1']);
    assert.deepEqual(barOut.rejected.map((r: any) => r.extId), ['B-2', 'B-3']);
    assert.match(barOut.rejected[1].error, /Пропавший/);
    const prods = await ok('GET', '/products', undefined, owner);
    assert.deepEqual([prods.find((x: any) => x.id === cola.id).stockQty, prods.find((x: any) => x.id === chips.id).stockQty], [8, -1]);
    const barRep1 = await ok('GET', '/reports?period=today', undefined, owner);
    assert.equal(barRep1.directions.barRevenue - barRep0.directions.barRevenue, 20000, 'с баланса — не выручка бара: она пришла пополнением');
    assert.equal(barRep1.directions.cogs - barRep0.directions.cogs, 2 * 5000 + 2 * 7000);
    assert.equal(barRep1.cash.bar - barRep0.cash.bar, 20000);
    // Из какой кассы и под каким номером — в таблице модуля; в продаже — только «чек ведёт касса ПК-зала»
    const pcSale = (await pool.query(`SELECT s.id, s.total, b.balance, s.payment_method, s.shift_id, s.note, s.kept_by FROM sales s JOIN pc_bar_sales b ON b.sale_id = s.id WHERE b.ext_id = 'B-1'`)).rows[0];
    assert.deepEqual([Number(pcSale.total), Number(pcSale.balance), pcSale.payment_method, pcSale.shift_id, pcSale.kept_by], [20000, 20000, 'cash', null, 'pchall']);
    assert.match(pcSale.note, /Касса ПК-зала · ПК 1 · Азиз/);
    // Деньги — в кассе зала: на сайте такую продажу не удалить и не вернуть
    const del = (await api('DELETE', `/sales/${pcSale.id}`, { reason: 'ошибка' }, admin)).data;
    assert.deepEqual([del.code, del.error], ['KEPT_SALE', 'Продажа из кассы ПК-зала — её деньги в кассе зала, здесь она не удаляется']);
    // Каталог изменился (остаток) — касса узнаёт по отпечатку
    assert.notEqual((await appCall('POST', '/heartbeat', { pcs: [] }, key)).data.productsHash, hb1);
    // Вход в кассу логином Tillo: список тех, кто может работать в кассе, и проверка пароля через сайт
    const hallStaff = (await appCall('GET', '/staff', undefined, key)).data.staff;
    const opdRow = hallStaff.find((x: any) => x.login === 'opd');
    assert.deepEqual([opdRow?.name, opdRow?.role], ['Кассир Д', 'operator']);
    assert.ok(hallStaff.some((x: any) => x.role === 'admin'), 'владелец и администраторы — администраторы кассы');
    assert.ok(!hallStaff.some((x: any) => x.login === 'master1'), 'мастер салона кассу не ведёт');
    assert.ok(!hallStaff.some((x: any) => 'password_hash' in x || 'passwordHash' in x), 'хешей паролей касса не получает');
    assert.equal((await appCall('GET', '/staff')).status, 401);
    assert.equal((await appCall('POST', '/staff/login', {})).status, 401, 'без ключа кассы — нет доступа, поля даже не проверяются');
    const hallLogin = (await appCall('POST', '/staff/login', { login: ' OPD ', password: 'opd-password' }, key)).data;
    assert.deepEqual([hallLogin.userId, hallLogin.role, hallLogin.version], [opdRow.userId, 'operator', opdRow.version]);
    assert.equal((await appCall('POST', '/staff/login', { login: 'opd', password: 'wrong-pass' }, key)).data.code, 'BAD_CREDENTIALS');
    assert.equal((await appCall('POST', '/staff/login', { login: 'master1', password: 'master-pass-1' }, key)).data.code, 'NOT_HALL_STAFF');
    assert.equal((await appCall('POST', '/staff/login', { login: 'op2', password: 'op2-password' }, key)).data.code, 'NOT_HALL_STAFF', 'сотрудник другого бизнеса');
    const hbStaff = (await appCall('POST', '/heartbeat', { pcs: [] }, key)).data.staffHash;
    assert.ok(typeof hbStaff === 'string' && hbStaff.includes(String(opdRow.userId)));
    // Гость сел играть на деньги с баланса: событий пока нет, но касса сообщает баланс «на сейчас».
    // Незнакомого облаку гостя такой баланс не заводит
    await appCall('POST', '/heartbeat', { pcs: [], guests: [{ extId: 'g-1', balance: 18000 }, { extId: 'g-unknown', balance: 5000 }] }, key);
    assert.deepEqual((await ok('GET', '/pc-hall', undefined, owner)).balances, { guests: 1, total: 18000 });
    assert.equal((await appCall('POST', '/heartbeat', { guests: [{ extId: 'g-1', balance: -1 }] }, key)).status, 400);
    // Событие старше этого баланса его не перезаписывает; сессия закончилась позже — её баланс берётся
    await appCall('POST', '/topups', { topups: [{ extId: 'T-6', guestExtId: 'g-1', amount: 500, cash: 500, at: iso(30), balanceAfter: 77 }] }, key);
    assert.equal(Number((await pool.query(`SELECT balance FROM pc_guests WHERE ext_id = 'g-1'`)).rows[0].balance), 18000);
    await appCall('POST', '/heartbeat', { guests: [{ extId: 'g-1', balance: 30000 }] }, key);
    // Приложение после переустановки берёт балансы из облака
    assert.deepEqual((await appCall('GET', '/guests', undefined, key)).data.guests.map((g: any) => [g.extId, g.balance]), [['g-1', 30000]]);

    // Онлайн-пополнение: без подключённой онлайн-оплаты ссылки не будет; касса узнаёт об этом из heartbeat
    assert.deepEqual((await appCall('POST', '/heartbeat', {}, key)).data.online, { on: false, provider: '', title: '', test: false });
    assert.equal((await appCall('POST', '/online-topups', { guestExtId: 'g-1', guestName: 'Азиз', amount: 20000 }, key)).data.code, 'ONLINE_OFF');
    await ok('PUT', '/integrations/online', { provider: 'test' }, owner);
    assert.deepEqual((await appCall('POST', '/heartbeat', {}, key)).data.online, { on: true, provider: 'test', title: 'Тестовая оплата', test: true });
    assert.equal((await appCall('POST', '/online-topups', { guestExtId: 'g-1', amount: 500 }, key)).status, 400, 'онлайн — от 1 000 сум');
    assert.equal((await appCall('POST', '/online-topups', { guestExtId: 'g-1', amount: 20000 })).status, 401);
    const ot = await appCall('POST', '/online-topups', { guestExtId: 'g-1', guestName: 'Азиз', amount: 20000 }, key);
    assert.equal(ot.status, 201);
    assert.deepEqual([ot.data.status, ot.data.amount, ot.data.applied, ot.data.guestExtId, ot.data.test], ['pending', 20000, false, 'g-1', true]);
    // Пока гость не заплатил, зачислять нечего и подтвердить зачисление нельзя
    assert.deepEqual((await appCall('GET', '/online-topups', undefined, key)).data.topups, []);
    assert.equal((await appCall('POST', `/online-topups/${ot.data.id}/applied`, {}, key)).data.code, 'NOT_PAID');
    // Гость оплатил на странице банка
    await ok('POST', `/public/pay/test/${ot.data.payUrl.split('/pay/test/')[1]}/pay`);
    assert.deepEqual((await appCall('GET', '/online-topups', undefined, key)).data.topups.map((t: any) => [t.id, t.status, t.amount, t.guestExtId, t.applied]), [[ot.data.id, 'paid', 20000, 'g-1', false]]);
    assert.equal((await appCall('GET', `/online-topups/${ot.data.id}`, undefined, key)).data.status, 'paid');
    // Кассир сайта такую оплату «не проведённой» не видит — её проводит касса зала
    assert.ok(!(await ok('GET', '/online-payments?state=unused', undefined, owner)).some((x: any) => x.description.startsWith('Пополнение баланса ПК-зала')));
    assert.ok((await ok('GET', '/online-payments', undefined, owner)).some((x: any) => x.description === 'Пополнение баланса ПК-зала: Азиз' && x.status === 'paid'));
    // Касса зачислила и подтвердила; повторное подтверждение — не ошибка
    await appCall('POST', `/online-topups/${ot.data.id}/applied`, {}, key);
    assert.equal((await appCall('POST', `/online-topups/${ot.data.id}/applied`, {}, key)).status, 200);
    assert.deepEqual((await appCall('GET', '/online-topups', undefined, key)).data.topups, []);
    assert.equal((await appCall('GET', `/online-topups/${ot.data.id}`, undefined, key)).data.applied, true);
    assert.equal((await appCall('GET', '/online-topups/999999', undefined, key)).status, 404);
    await ok('DELETE', '/integrations/online', undefined, owner);

    // Лицензия кассы: без ключа подписи сервер лицензий не выдаёт (касса работает без проверки); с ключом — подписанная, действует неделю
    assert.deepEqual((await appCall('GET', '/license?machine=KASSA-1', undefined, key)).data, { configured: false });
    const { config } = await import('./config.js');
    const { generateKeyPairSync, verify: verifySig } = await import('node:crypto');
    const kp = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    (config as { licenseSigningKey: string }).licenseSigningKey = kp.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const lic = (await appCall('GET', `/license?machine=${encodeURIComponent((await pool.query('SELECT machine FROM club_apps ORDER BY id DESC LIMIT 1')).rows[0].machine)}`, undefined, key)).data;
    assert.equal(lic.configured, true);
    const payload = JSON.parse(lic.payload);
    assert.deepEqual([payload.v, payload.pcs, payload.state === 'expired'], [1, 100, false]);
    assert.ok(Date.parse(payload.until) - Date.parse(payload.issuedAt) === 7 * 86_400_000);
    const ok1 = verifySig('sha256', Buffer.from(`tillo-license|${lic.payload}`), { key: kp.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(lic.signature, 'base64'));
    const tampered = verifySig('sha256', Buffer.from(`tillo-license|${lic.payload.replace('"pcs":100', '"pcs":999')}`), { key: kp.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(lic.signature, 'base64'));
    assert.deepEqual([ok1, tampered], [true, false], 'подпись верна, правка лицензии её ломает');
    assert.equal((await ok('GET', '/pc-hall', undefined, owner)).apps[0].suspectMachine, null);
    // Ключ пришёл с другого компьютера — сайт запоминает, владелец увидит предупреждение
    await appCall('GET', '/license?machine=ДРУГОЙ-ПК', undefined, key);
    assert.equal((await ok('GET', '/pc-hall', undefined, owner)).apps[0].suspectMachine, 'ДРУГОЙ-ПК');
    assert.equal((await appCall('GET', '/license')).status, 401);
    (config as { licenseSigningKey: string }).licenseSigningKey = '';

    // Постоплата по уровню доверия: гость зала связан с клиентом по телефону, лимит долга зависит от уровня клиента
    let credit = await ok('GET', '/pc-hall/credit', undefined, owner);
    assert.deepEqual([credit.configured, credit.levels.map((l: any) => l.name), credit.levels.map((l: any) => l.suggested)], [false, ['Новичок', 'Постоянный', 'Проверенный', 'VIP'], [0, 0, 50000, 150000]]);
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, [], 'пока лимиты не заданы — долга нет');
    const opt = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'opt', password: 'opt-password' }) })).json()).token;
    const trustCfg = await ok('GET', '/trust/settings', undefined, owner);
    const saveTrust = (patch: object) => api('PUT', '/trust/settings', { ...Object.fromEntries(['on', 'debtMin', 'levels', 'presets', 'weights', 'longSessionMin', 'offpeakFrom', 'offpeakTo'].map((k) => [k, trustCfg[k]])), ...patch }, owner);
    const gc = await ok('POST', '/customers', { name: 'Азиз из клуба', phone: '+998 90 123 00 01', consent: true }, owner);
    assert.equal((await api('PUT', '/pc-hall/credit', { limits: [{ level: 'Волшебник', limit: 1000 }] }, owner)).status, 400);
    assert.equal((await api('PUT', '/pc-hall/credit', { limits: [{ level: 'VIP', limit: 5 }, { level: 'vip', limit: 6 }] }, owner)).status, 400);
    assert.equal((await api('PUT', '/pc-hall/credit', { limits: [] }, '')).status, 401);
    credit = await ok('PUT', '/pc-hall/credit', { limits: [{ level: 'Проверенный', limit: 50000 }, { level: 'VIP', limit: 150000 }] }, owner);
    assert.deepEqual(credit.levels.map((l: any) => l.limit), [0, 0, 50000, 150000]);
    // Программа баллов доверия выключена — лимитов нет, даже если они заданы
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, []);
    assert.equal((await saveTrust({ on: true })).status, 200);
    // Включена, но у клиента мало баллов (Новичок) — лимита нет; дали 160 баллов — «Проверенный»
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, []);
    await ok('POST', `/trust/customers/${gc.id}/adjust`, { delta: 160, reason: 'Проверка постоплаты' }, opt);
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, [{ extId: 'g-1', level: 'Проверенный', limit: 50000 }]);
    await ok('POST', `/trust/customers/${gc.id}/adjust`, { delta: 300, reason: 'Ещё' }, opt);
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, [{ extId: 'g-1', level: 'VIP', limit: 150000 }]);
    // «Под наблюдением» — долга нет, как бы ни были высоки баллы
    await ok('PUT', `/customers/${gc.id}`, { name: 'Азиз из клуба', phone: '+998 90 123 00 01', consent: true, trustStatus: 'watch', statusReason: 'Проверка постоплаты' }, owner);
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, []);
    assert.equal((await appCall('GET', '/credit')).status, 401);
    await saveTrust({ on: false });

    // Отключили — ключ не действует; новый код — подключается заново
    await ok('DELETE', `/pc-hall/apps/${created.id}`, undefined, owner);
    assert.equal((await appCall('GET', '/me', undefined, key)).data.code, 'APP_REVOKED');
    const again = await ok('POST', `/pc-hall/apps/${created.id}/code`, {}, owner);
    const key2 = (await appCall('POST', '/pair', { code: again.code })).data.key;
    assert.equal((await appCall('GET', '/me', undefined, key2)).status, 200);
    assert.equal((await appCall('GET', '/me', undefined, key)).status, 401, 'старый ключ так и не действует');
  });

  test('регистрация и подписка: бизнес регистрируется сам, пробный период, после окончания — только просмотр, оплата продлевает', async () => {
    const post = async (path: string, body: unknown) => {
      const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, data: (await r.json().catch(() => ({}))) as any };
    };
    const root = (await post('/auth/login', { username: 'root', password: 'root-password-1' })).data.token as string;
    const form = { businessName: 'Чайхана Новая', fullName: 'Жасур', phone: '90 123 45 67', username: 'jasur', password: 'jasur-pass-1' };
    const state = async (t: string) => (await ok('GET', '/auth/me', undefined, t)).subscription.state;

    // По умолчанию регистрация закрыта; открывает её только администратор системы
    assert.deepEqual(await ok('GET', '/signup', undefined, ''), { open: false, trialDays: 14 });
    assert.equal((await post('/signup', form)).data.code, 'SIGNUP_CLOSED');
    const settings = { signupOpen: true, trialDays: 7, graceDays: 2, payContact: 'Telegram @tillo' };
    assert.equal((await api('PUT', '/platform/billing/settings', settings, owner)).status, 403);
    await ok('PUT', '/platform/billing/settings', settings, root);
    assert.deepEqual(await ok('GET', '/signup', undefined, ''), { open: true, trialDays: 7 });

    // Проверки формы: занятый логин, телефон, короткий пароль, ловушка для ботов
    assert.equal((await post('/signup', { ...form, username: 'owner' })).data.field, 'username');
    assert.equal((await post('/signup', { ...form, phone: '123' })).data.field, 'phone');
    assert.equal((await post('/signup', { ...form, password: 'short' })).data.field, 'password');
    assert.equal((await post('/signup', { ...form, website: 'http://spam' })).status, 400);

    const reg = await post('/signup', form);
    assert.equal(reg.status, 201, JSON.stringify(reg.data));
    const tok = reg.data.token as string;
    const u = reg.data.user;
    assert.deepEqual([u.role, u.businessName, u.mustChangePassword, u.onboardingDone], ['owner', 'Чайхана Новая', false, false]);
    assert.deepEqual([u.subscription.state, u.subscription.daysLeft, u.subscription.readOnly], ['trial', 7, false]);
    const B = u.businessId as number;
    // Входит своим паролем; бизнес пустой — чужих данных в нём нет
    assert.equal((await post('/auth/login', { username: 'jasur', password: 'jasur-pass-1' })).status, 200);
    await ok('POST', '/settings/onboarding', { name: 'Чайхана Новая', modules: ['cafe', 'bar'], industry: 'cafe' }, tok);
    assert.equal((await ok('GET', '/products', undefined, tok)).length, 0);

    // Администратор системы видит, откуда бизнес и телефон для связи; прежние бизнесы работают без ограничения
    const row = (await ok('GET', '/platform/businesses', undefined, root)).find((x: any) => x.id === B);
    assert.deepEqual([row.signupSource, row.contactPhone, row.subscription.state], ['self', '+998901234567', 'trial']);
    assert.equal(await state(owner), 'free');

    // Тарифы ведёт администратор системы; владелец видит действующие и как оплатить
    const plan = await ok('POST', '/platform/billing/plans', { name: 'Базовый', price: 150000, description: 'Одна точка' }, root);
    const hidden = await ok('POST', '/platform/billing/plans', { name: 'Старый', price: 1, isActive: false }, root);
    let mine = await ok('GET', '/billing', undefined, tok);
    assert.deepEqual([mine.subscription.state, mine.plans.map((x: any) => x.name), mine.payContact, mine.payments.length], ['trial', ['Базовый'], 'Telegram @tillo', 0]);
    assert.equal((await api('GET', '/billing')).status, 403, 'кассиру подписка не показывается');
    assert.equal((await api('GET', '/platform/billing', undefined, tok)).status, 403);

    // Пробный период закончился: льготные дни — работает, дальше — только просмотр
    await pool.query(`UPDATE businesses SET trial_until = now() - interval '1 day' WHERE id = $1`, [B]);
    assert.equal(await state(tok), 'grace');
    await ok('POST', '/products', { name: 'Чай', price: 5000, trackStock: false }, tok);
    await pool.query(`UPDATE businesses SET trial_until = now() - interval '5 days' WHERE id = $1`, [B]);
    const me = await ok('GET', '/auth/me', undefined, tok);
    assert.deepEqual([me.subscription.state, me.subscription.readOnly], ['expired', true]);
    const denied = await api('POST', '/products', { name: 'Плов', price: 30000, trackStock: false }, tok);
    assert.deepEqual([denied.status, denied.data.code], [402, 'SUBSCRIPTION_EXPIRED']);
    assert.equal((await ok('GET', '/products', undefined, tok)).length, 1, 'данные видны');
    assert.equal((await post('/auth/login', { username: 'jasur', password: 'jasur-pass-1' })).status, 200, 'войти можно');
    assert.equal((await ok('GET', '/billing', undefined, tok)).subscription.state, 'expired');

    // Оплата: срок от сегодня, тариф и история; повторная оплата продлевает от конца срока
    assert.equal((await api('POST', `/platform/billing/businesses/${B}/payments`, { planId: 999999, months: 1, amount: 1 }, root)).data.field, 'planId');
    await ok('POST', `/platform/billing/businesses/${B}/payments`, { planId: plan.id, months: 1, amount: 150000, note: 'наличными' }, root);
    mine = await ok('GET', '/billing', undefined, tok);
    assert.deepEqual([mine.subscription.state, mine.subscription.planName, mine.payments.length, mine.payments[0].amount], ['paid', 'Базовый', 1, 150000]);
    assert.ok(mine.subscription.daysLeft >= 28 && mine.subscription.daysLeft <= 31);
    await ok('POST', '/products', { name: 'Плов', price: 30000, trackStock: false }, tok);
    // Сам себе оплату владелец не запишет
    assert.equal((await api('POST', `/platform/billing/businesses/${B}/payments`, { planId: plan.id, months: 1, amount: 150000 }, tok)).status, 403);
    await ok('POST', `/platform/billing/businesses/${B}/payments`, { months: 2, amount: 300000 }, root);
    const days = (await ok('GET', '/auth/me', undefined, tok)).subscription.daysLeft;
    assert.ok(days >= 88 && days <= 93, `три месяца подряд, а не от сегодня: ${days}`);
    assert.equal((await ok('GET', `/platform/billing/businesses/${B}/payments`, undefined, root)).length, 2);
    // Оплаты записаны в журнал бизнеса — владелец их видит
    assert.equal(Number((await pool.query(`SELECT COUNT(*) FROM audit_log WHERE business_id = $1 AND action = 'platform.subscription_payment'`, [B])).rows[0].count), 2);

    // Продление пробного периода и «без ограничения»
    await pool.query(`UPDATE businesses SET paid_until = now() - interval '10 days', trial_until = now() - interval '40 days' WHERE id = $1`, [B]);
    assert.equal(await state(tok), 'expired');
    const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    await ok('PUT', `/platform/billing/businesses/${B}/access`, { trialUntil: day }, root);
    assert.equal(await state(tok), 'trial');
    await pool.query(`UPDATE businesses SET trial_until = now() - interval '40 days' WHERE id = $1`, [B]);
    await ok('PUT', `/platform/billing/businesses/${B}/access`, { free: true }, root);
    assert.equal(await state(tok), 'free');
    assert.equal((await api('PUT', `/platform/billing/businesses/${B}/access`, {}, root)).status, 400);

    // Новый бизнес владельца получает свой пробный период; тариф можно удалить — история оплат остаётся
    const second = await ok('POST', '/account/businesses', { name: 'Чайхана 2', industry: 'cafe' }, tok);
    assert.equal(second.user.subscription.state, 'trial');
    // Отрасль «ПК-клуб»: компьютеры ведёт приложение, на сайте — точки (приставки), бар, смены; чужой отрасли в списке нет
    const pcClub = await ok('POST', '/account/businesses', { name: 'ПК-клуб Тест', industry: 'pc_club' }, tok);
    assert.equal(pcClub.user.industry, 'pc_club');
    await ok('POST', '/settings/onboarding', { name: 'ПК-клуб Тест', industry: 'pc_club', modules: ['stations', 'bar', 'shifts', 'debts'] }, pcClub.token);
    assert.equal((await api('PUT', '/settings/modules', { modules: ['stations', 'bar', 'shifts', 'debts', 'salon'] }, pcClub.token)).data.code, 'OWN_BUSINESS');
    assert.equal((await api('POST', '/account/businesses', { name: 'Клиника', industry: 'clinic' }, tok)).status, 400);
    await ok('DELETE', `/platform/billing/plans/${plan.id}`, undefined, root);
    await ok('DELETE', `/platform/billing/plans/${hidden.id}`, undefined, root);
    assert.equal((await ok('GET', `/platform/billing/businesses/${B}/payments`, undefined, root))[1].planName, 'Базовый');
    // Закрыли регистрацию — снова нельзя
    await ok('PUT', '/platform/billing/settings', { signupOpen: false, trialDays: 14, graceDays: 3, payContact: '' }, root);
    assert.equal((await post('/signup', { ...form, username: 'jasur2' })).data.code, 'SIGNUP_CLOSED');
  });

  test('подписка по модулям: цена = ядро + модули, за компьютер сверх включённых, пробный срок нового модуля, год = 10 месяцев', async () => {
    const root = ((await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'root', password: 'root-password-1' }) })).json()) as any).token as string;
    const was = (await pool.query('SELECT modules, module_since FROM business_settings WHERE business_id = 1')).rows[0];
    const settings = { signupOpen: false, trialDays: 14, graceDays: 3, payContact: '' };
    try {
      // Цены не заданы — владельцу ничего не показывается
      assert.equal((await ok('GET', '/billing', undefined, owner)).quote.priced, false);
      await setModules(['stations', 'bar', 'pchall']);
      await pool.query(`UPDATE business_settings SET module_since = '{}'::jsonb WHERE business_id = 1`);
      await ok('PUT', '/platform/billing/settings', { ...settings, corePrice: 100000, yearMonths: 10, moduleTrialDays: 14 }, root);
      // Цены ведёт только администратор системы; неизвестный модуль и «единицы» у модуля без единиц — отказ
      const prices = [
        { module: 'bar', price: 20000, unitPrice: 0, includedUnits: 0 },
        { module: 'pchall', price: 50000, unitPrice: 3000, includedUnits: 2 },
      ];
      assert.equal((await api('PUT', '/platform/billing/prices', { prices }, owner)).status, 403);
      assert.equal((await api('PUT', '/platform/billing/prices', { prices: [{ module: 'nope', price: 1, unitPrice: 0, includedUnits: 0 }] }, root)).status, 400);
      assert.equal((await api('PUT', '/platform/billing/prices', { prices: [{ module: 'bar', price: 1, unitPrice: 5, includedUnits: 0 }] }, root)).status, 400);
      const saved = await ok('PUT', '/platform/billing/prices', { prices }, root);
      assert.deepEqual(saved.prices.find((x: any) => x.module === 'pchall'), { module: 'pchall', label: 'ПК-зал', price: 50000, unitPrice: 3000, includedUnits: 2, unitLabel: 'компьютер' });
      // К компьютерам, что остались от других проверок, добавляем пять; сверх двух включённых — по 3 000
      const have = (await pool.query('SELECT COUNT(*)::int AS n FROM pc_hosts WHERE business_id = 1 AND is_active')).rows[0].n as number;
      const pcCost = 50000 + Math.max(0, have + 5 - 2) * 3000;
      for (let i = 1; i <= 5; i++) await pool.query(`INSERT INTO pc_hosts (business_id, ext_id, name) VALUES (1, $1, $2)`, [`bill-${i}`, `ПК ${i}`]);
      let q = (await ok('GET', '/billing', undefined, owner)).quote;
      assert.equal(q.priced, true);
      assert.equal(q.lines[0].amount, 100000);
      assert.equal(q.lines.find((l: any) => l.title === 'ПК-зал').amount, pcCost);
      assert.equal(q.month, 100000 + 20000 + pcCost);
      assert.equal(q.year, q.month * 10, 'год вперёд — десять месяцев');
      assert.match(q.lines.find((l: any) => l.title === 'ПК-зал').note, new RegExp(`${have + 5} компьютер.*из них 2 включено`));
      // Администратор видит цену чужого бизнеса, не заходя в него
      assert.equal((await ok('GET', '/platform/billing/businesses/1/quote', undefined, root)).month, q.month);
      // Модуль, включённый только что, первые 14 дней бесплатен; повторное включение срок не обновляет
      const base = [...new Set([...(was.modules as string[]).filter((m) => m !== 'pchall'), 'stations', 'bar'])];
      await setModules(base);
      await pool.query(`UPDATE business_settings SET module_since = '{}'::jsonb WHERE business_id = 1`);
      await ok('PUT', '/settings/modules', { modules: [...base, 'pchall'] }, owner);
      const since = (await pool.query('SELECT module_since FROM business_settings WHERE business_id = 1')).rows[0].module_since;
      assert.ok(since.pchall && !since.bar, 'отмечен только что включённый модуль');
      q = (await ok('GET', '/billing', undefined, owner)).quote;
      assert.equal(q.lines.find((l: any) => l.title === 'ПК-зал').amount, 0);
      assert.match(q.lines.find((l: any) => l.title === 'ПК-зал').note, /пробный срок до/);
      assert.equal(q.month, 100000 + 20000, 'в цене пока ядро и бар');
      await pool.query(`UPDATE business_settings SET module_since = jsonb_set(module_since, '{pchall}', to_jsonb(to_char(now() - interval '20 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))) WHERE business_id = 1`);
      assert.equal((await ok('GET', '/billing', undefined, owner)).quote.lines.find((l: any) => l.title === 'ПК-зал').amount, pcCost);
    } finally {
      await pool.query(`DELETE FROM pc_hosts WHERE ext_id LIKE 'bill-%'`);
      await pool.query('DELETE FROM billing_module_prices');
      await pool.query('UPDATE platform_settings SET core_price = 0, year_months = 10, module_trial_days = 14 WHERE id = 1');
      await pool.query('UPDATE business_settings SET modules = $1, module_since = $2 WHERE business_id = 1', [was.modules, was.module_since]);
    }
  });

  test('магазин: заказ из Telegram-бота — каталог и корзина, остаток, доставка, уведомления клиенту и владельцу, отмена', async () => {
    const tgLib = await import('./core/telegram/index.js');
    const calls: Array<{ method: string; body: any }> = [];
    tgLib.setTelegramSender(async (method, body) => {
      calls.push({ method, body });
      return { ok: true, result: {} };
    }, 'tillo_test_bot');
    const hook = (u: object) =>
      fetch(base + '/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': tgLib.webhookSecret() }, body: JSON.stringify({ update_id: 1, ...u }) });
    const CLIENT = 8801;
    const BOSS = 8802;
    const msg = (extra: object, id = CLIENT) => hook({ message: { message_id: 1, chat: { id, type: 'private' }, from: { id, first_name: 'Дильноза' }, ...extra } });
    const press = (data: string) => hook({ callback_query: { id: 'cb', from: { id: CLIENT, first_name: 'Дильноза' }, data, message: { message_id: 70, chat: { id: CLIENT, type: 'private' } } } });
    /** Экраны клиента (сообщения и их правки) — без того, что ушло владельцу */
    const screens = () => calls.filter((c) => c.method !== 'answerCallbackQuery' && c.body.text && Number(c.body.chat_id) === CLIENT);
    const lastText = () => String(screens().at(-1)?.body.text ?? '');
    const lastButtons = (): Array<{ text: string; callback_data: string }> => (screens().at(-1)?.body.reply_markup?.inline_keyboard ?? []).flat();
    const lastNote = () => String(calls.filter((c) => c.method === 'answerCallbackQuery').at(-1)?.body.text ?? '');
    const button = (re: RegExp) => {
      const b = lastButtons().find((x) => re.test(x.text));
      assert.ok(b, `нет кнопки ${re} среди: ${lastButtons().map((x) => x.text).join(' | ')}`);
      return b!.callback_data;
    };
    const to = (chat: number) => calls.filter((c) => c.method === 'sendMessage' && Number(c.body.chat_id) === chat).map((c) => String(c.body.text));
    const login = async (username: string, password: string) =>
      (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).json()) as any;

    try {
      // Отдельный магазин со своим владельцем и администратором
      const root = (await login('root', 'root-password-1')).token;
      const c = await ok('POST', '/platform/businesses', { name: 'Маркет Бот', ownerUsername: 'botshop', ownerFullName: 'Шахзод', industry: 'shop' }, root);
      const first = (await login('botshop', c.owner.tempPassword)).token;
      await ok('POST', '/auth/change-password', { currentPassword: c.owner.tempPassword, newPassword: 'botshop-pass-1' }, first);
      const boss = (await login('botshop', 'botshop-pass-1')).token as string;
      await ok('POST', '/settings/onboarding', { name: 'Маркет Бот', industry: 'shop', modules: ['shop', 'bar', 'shifts', 'debts', 'telegram', 'delivery'] }, boss);
      const S = c.id as number;
      await ok('POST', '/users', { username: 'botadm', password: 'botadm-pass-1', fullName: 'Админ', role: 'admin' }, boss);
      const adm = (await login('botadm', 'botadm-pass-1')).token as string;
      const cola = await ok('POST', '/products', { name: 'Кола 1л', price: 12000, costPrice: 8000, category: 'Напитки', trackStock: true, stockQty: 3 }, boss);
      const chips = await ok('POST', '/products', { name: 'Чипсы', price: 8000, category: 'Снеки', trackStock: false }, boss);
      await ok('POST', '/products', { name: 'Сок', price: 9000, category: 'Напитки', trackStock: true, stockQty: 0 }, boss);
      await ok('POST', '/products', { name: 'Сыр', price: 90000, category: 'Сыры', byWeight: true, trackStock: false }, boss);

      // Приём заказов включает тот, кто управляет настройками; ссылка ведёт в каталог этого магазина
      let st = await rpc(boss).shop.settings();
      assert.deepEqual([st.onlineOrders, st.telegramModule, st.deliveryModule, st.orderLink], [false, true, true, `https://t.me/tillo_test_bot?start=m${S}`]);
      await msg({ text: `/start m${S}` });
      assert.doesNotMatch(lastText(), /Маркет Бот/, 'пока приём заказов выключен, ссылка магазин не открывает');
      st = await rpc(boss).shop.saveSettings({ onlineOrders: true });
      assert.equal(st.onlineOrders, true);

      // Владелец подключил свой Telegram — ему придёт новый заказ
      const ownerLink = await ok('POST', '/telegram/owner/link', undefined, boss);
      await msg({ text: `/start u${/start=u([0-9a-f]{32})$/.exec(ownerLink.url)![1]}` }, BOSS);

      // Клиент пришёл по ссылке: знакомство, номер — и сразу каталог только этого магазина
      await msg({ text: `/start m${S}` });
      assert.match(lastText(), /заказать в «Маркет Бот»/);
      await msg({ contact: { phone_number: '+998907770011', user_id: CLIENT, first_name: 'Дильноза' } });
      assert.match(lastText(), /Выберите раздел/);
      // Нет в наличии и весовое в каталог бота не попадают
      assert.deepEqual(lastButtons().map((b) => b.text).slice(0, 2), ['Напитки · 1', 'Снеки · 1']);

      // Товар добавляется нажатием; больше остатка не положить
      await press(button(/Напитки/));
      const addCola = button(/Кола 1л/);
      await press(addCola);
      assert.match(lastNote(), /Добавлено: Кола 1л/);
      await press(addCola);
      await press(addCola);
      assert.match(lastButtons()[0].text, /^✅ 3 × Кола 1л/);
      await press(addCola);
      assert.match(lastNote(), /только 3 шт/);
      await press(`o:${S}`);
      await press(button(/Снеки/));
      await press(button(/Чипсы/));
      // Корзина: минус убирает одну штуку, итог пересчитывается
      await press(`ok:${S}`);
      assert.match(lastText(), /Кола 1л — 3 ×/);
      await press(`om:${S}:${cola.id}`);
      assert.match(lastText(), /Кола 1л — 2 ×/);
      assert.match(lastText(), /Итого: <b>32[\s\u00a0\u202f]000 сум<\/b>/);

      // Доставка: бот ждёт адрес текстом, короткий не принимает
      await press(`of:${S}`);
      assert.match(lastText(), /Как получите заказ/);
      await press(`og:${S}:2`);
      assert.match(lastText(), /Напишите адрес/);
      await msg({ text: 'аб' });
      assert.match(lastText(), /подробнее/);
      await msg({ text: 'Чиланзар 5, дом 12, кв. 40' });
      assert.match(lastText(), /Проверьте заказ/);
      assert.match(lastText(), /доставка — Чиланзар 5, дом 12, кв. 40/);
      calls.length = 0;
      // Живые данные: запрос от бота идёт без сотрудника — экраны «Магазин» и «Доставка» бизнеса всё равно узнают о заказе
      const liveLib = await import('./core/live/index.js');
      const liveTopics: string[] = [];
      const liveSub = liveLib.subscribe(S, undefined, (ev) => liveTopics.push(...ev.topics));
      await press(`oy:${S}`);
      assert.match(lastNote(), /Заказ №\d+ принят/);
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(liveTopics.includes('shop') && liveTopics.includes('delivery'), `темы: ${liveTopics.join(', ')}`);

      // Заказ — обычный заказ «Магазина» с пометкой Telegram; остаток до оплаты не списан, корзина пуста
      let orders = await rpc(adm).shop.orders();
      assert.equal(orders.length, 1);
      const o1 = orders[0];
      assert.deepEqual([o1.source, o1.status, o1.fulfillment, o1.address, o1.customerName, o1.total], ['telegram', 'open', 'delivery', 'Чиланзар 5, дом 12, кв. 40', 'Дильноза', 32000]);
      assert.deepEqual(o1.items.map((i: any) => [i.name, i.qty]), [['Кола 1л', 2], ['Чипсы', 1]]);
      assert.equal(Number((await pool.query('SELECT COUNT(*) FROM telegram_carts WHERE chat_id = $1', [CLIENT])).rows[0].count), 0);
      assert.equal((await ok('GET', '/products', undefined, boss)).find((x: any) => x.id === cola.id).stockQty, 3);
      // Владельцу — новый заказ; клиенту — подтверждение
      assert.match(to(BOSS).join('\n'), new RegExp(`Новый заказ №${o1.id}`));
      assert.match(to(BOSS).join('\n'), /Доставка: Чиланзар 5/);
      assert.match(lastText(), new RegExp(`Заказ №${o1.id} принят`));

      // Оплата кассиром списывает склад, доставка идёт по шагам — клиент узнаёт о каждом
      await rpc(adm).shifts.open({ cashStart: 0 });
      await rpc(adm).shop.pay({ id: o1.id, method: 'cash' });
      assert.equal((await rpc(adm).delivery.orders()).find((x) => x.id === o1.id)?.deliveryStatus, 'ready', 'оплачен — ждёт курьера');
      await rpc(adm).delivery.advance({ id: o1.id });
      const done = await rpc(adm).delivery.advance({ id: o1.id });
      assert.equal(done.deliveryStatus, 'done');
      assert.equal((await asApi(rpc(adm).delivery.advance({ id: o1.id }))).data.code, 'NOT_ACTIVE', 'вручённый заказ дальше не двигается');
      assert.ok(!(await rpc(adm).delivery.orders()).some((x) => x.id === o1.id), 'вручённый — не в списке курьера');
      await new Promise((r) => setTimeout(r, 300));
      assert.equal((await ok('GET', '/products', undefined, boss)).find((x: any) => x.id === cola.id).stockQty, 1);
      const told = to(CLIENT).join('\n');
      assert.match(told, new RegExp(`Заказ №${o1.id} оплачен`));
      assert.match(told, /передан курьеру/);
      assert.match(told, /вручён/);
      await msg({ text: '📦 Мои заказы' });
      assert.match(lastText(), new RegExp(`№${o1.id} · Маркет Бот`));
      assert.match(lastText(), /📦 вручён/);

      // Самовывоз и отмена клиентом: пока заказ не оплачен
      await press(`oc:${S}:1:0`);
      await press(button(/Чипсы/));
      await press(`of:${S}`);
      await press(`og:${S}:1`);
      assert.match(lastText(), /заберу сам/);
      await press(`oy:${S}`);
      orders = await rpc(adm).shop.orders();
      const o2 = orders.find((x) => x.status === 'open')!;
      assert.deepEqual([o2.source, o2.fulfillment, o2.total], ['telegram', 'pickup', 8000]);
      await press('oo');
      await press(button(new RegExp(`Отменить №${o2.id}`)));
      liveTopics.length = 0;
      await press(`ozy:${S}:${o2.id}`);
      assert.match(lastNote(), /отменён/);
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(liveTopics.includes('shop'), `отмена клиентом — темы: ${liveTopics.join(', ')}`);
      liveSub.unsubscribe();
      const cancelled = (await rpc(adm).shop.orders()).find((x) => x.id === o2.id)!;
      assert.deepEqual([cancelled.status, cancelled.cancelReason], ['cancelled', 'Отменил клиент в Telegram']);
      // Чужой чат чужой заказ не отменит; оплаченный — тоже нельзя
      await press(`ozy:${S}:${o1.id}`);
      assert.match(lastNote(), /уже оплачен/);

      // Магазин отменил заказ — клиент узнаёт причину
      await press(`oc:${S}:1:0`);
      await press(button(/Чипсы/));
      await press(`of:${S}`);
      await press(`og:${S}:1`);
      await press(`oy:${S}`);
      const o3 = (await rpc(adm).shop.orders()).find((x) => x.status === 'open')!;
      calls.length = 0;
      await rpc(adm).shop.cancel({ id: o3.id, reason: 'Закончились чипсы' });
      await new Promise((r) => setTimeout(r, 300));
      assert.match(to(CLIENT).join('\n'), /отменён магазином\. Причина: Закончились чипсы/);

      // Заказ, собранный кассиром: самовывоз — сразу; доставка — только с адресом; весовой товар — на кассе
      const staff = await rpc(adm).shop.create({ customerName: 'Гость у прилавка', items: [{ productId: chips.id, qty: 2 }] });
      assert.deepEqual([staff.source, staff.status, staff.fulfillment, staff.total], ['staff', 'open', 'pickup', 16000]);
      assert.equal((await asApi(rpc(adm).shop.create({ items: [{ productId: chips.id, qty: 1 }], fulfillment: 'delivery' }))).data.field, 'address');
      assert.equal((await asApi(rpc(adm).shop.create({ items: [] }))).data.error, 'Добавьте товар');
      await rpc(adm).shop.cancel({ id: staff.id });

      // Товар раскупили, пока он лежал в корзине, — заказ не создаётся
      await press(`oc:${S}:0:0`);
      await press(button(/Кола 1л/));
      await ok('PUT', `/products/${cola.id}`, { name: 'Кола 1л', price: 12000, category: 'Напитки', trackStock: true, isActive: false }, boss);
      await press(`of:${S}`);
      assert.match(lastNote(), /Корзина пуста/);
      assert.equal(chips.id > 0, true);

      // Выключили приём заказов — каталог из бота закрыт, кассиру настройка недоступна
      await ok('POST', '/users', { username: 'botop', password: 'botop-pass-1', fullName: 'Кассир', role: 'operator' }, boss);
      const op = (await login('botop', 'botop-pass-1')).token as string;
      assert.equal((await asApi(rpc(op).shop.saveSettings({ onlineOrders: false }))).status, 403, 'кассир приём заказов не выключает');
      assert.equal((await rpc(op).shop.settings()).onlineOrders, true, 'но видит, включён ли он');
      await rpc(boss).shop.saveSettings({ onlineOrders: false });
      await press(`o:${S}`);
      assert.match(lastText(), /не принимает заказы/);
    } finally {
      tgLib.setTelegramSender(null, null);
    }
  });
  test('учебный центр: курс и группа, ученик с родителем, начисления по доле занятий, оплата, посещаемость, учитель, должники, зарплата учителя', async () => {
    await setModules(['school', 'shifts', 'expenses']);
    const bill = await import('./industries/school/school.billing.js');
    const { todayInBusinessTz } = await import('./core/lib/clock.js');
    const today = todayInBusinessTz();
    const thisMonth = bill.monthBounds(today).first;
    const prevMonth = bill.monthBounds(new Date(Date.parse(`${thisMonth}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)).first;

    // Курс и учитель: справочник ведёт владелец, учитель — роль «master»
    assert.equal((await api('POST', '/school/courses', { name: 'Английский A1', monthlyPrice: 400_000 }, operator)).status < 300, true, 'администратор центра тоже заводит курсы');
    const course = await ok('POST', '/school/courses', { name: 'IELTS', monthlyPrice: 600_000, description: 'Подготовка к экзамену' }, owner);
    const teacher = await ok('POST', '/users', { username: 'teacher1', password: 'teacher-pass-1', fullName: 'Малика', role: 'master' }, admin);
    const tToken = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'teacher1', password: 'teacher-pass-1' }) })).json()).token;
    const MWF = [0, 2, 4];
    const group = await ok('POST', '/school/groups', {
      courseId: course.id, name: 'IELTS вечер', teacherId: teacher.id, room: '2', days: MWF, startsAt: '18:00', durationMin: 90,
      payKind: 'lesson', payValue: 50_000, startedOn: prevMonth,
    }, owner);
    assert.equal(group.monthlyPrice, 600_000, 'цена — от курса');
    const other = await ok('POST', '/school/groups', { courseId: course.id, name: 'IELTS утро', days: [1, 3], startsAt: '09:00', durationMin: 60, monthlyPrice: 500_000, payKind: 'percent', payValue: 40, startedOn: prevMonth }, owner);
    assert.equal(other.monthlyPrice, 500_000);
    assert.equal((await api('POST', '/school/groups', { courseId: course.id, name: 'x', days: [], startsAt: '09:00', durationMin: 60, startedOn: prevMonth }, owner)).status, 400);
    assert.equal((await api('POST', '/school/groups', { courseId: course.id, name: 'x', days: [1], startsAt: '09:00', durationMin: 60, payKind: 'percent', payValue: 150, startedOn: prevMonth }, owner)).status, 400);
    // Накладки: учитель уже ведёт «IELTS вечер» в Пн 18:00–19:30; кабинет 2 занят тогда же
    const clash = await api('POST', '/school/groups', { courseId: course.id, name: 'Пересечение', teacherId: teacher.id, days: [0], startsAt: '19:00', durationMin: 60, startedOn: prevMonth }, owner);
    assert.equal(clash.status, 409);
    assert.match(clash.data.error, /У учителя в это время уже группа «IELTS вечер»/);
    const roomClash = await api('POST', '/school/groups', { courseId: course.id, name: 'Кабинет', room: '2', days: [2], startsAt: '17:30', durationMin: 60, startedOn: prevMonth }, owner);
    assert.equal(roomClash.status, 409);
    assert.match(roomClash.data.error, /Кабинет 2 в это время занят/);
    assert.equal((await api('POST', '/school/groups', { courseId: course.id, name: 'Позже', teacherId: teacher.id, room: '2', days: [0], startsAt: '19:30', durationMin: 60, startedOn: prevMonth }, owner)).status < 300, true, 'сразу после — можно');

    // Ученик пришёл 15-го прошлого месяца: прошлый месяц — по доле занятий, текущий — полностью
    const joinedOn = `${prevMonth.slice(0, 7)}-15`;
    const en = await ok('POST', '/school/enrollments', { groupId: group.id, joinedOn, student: { name: 'Азиз', parentName: 'Дилноза', parentPhone: '+998 90 555 66 77' } });
    assert.equal((await api('POST', '/school/enrollments', { groupId: group.id, joinedOn, customerId: en.customerId })).status, 409, 'дважды в одну группу нельзя');
    const g = { days: MWF, startedOn: prevMonth };
    const prevCharge = bill.monthCharge(600_000, g, { joinedOn, leftOn: null }, prevMonth)!;
    const curCharge = bill.monthCharge(600_000, g, { joinedOn, leftOn: null }, thisMonth)!;
    assert.ok(prevCharge.amount < 600_000 && prevCharge.amount > 0);
    let card = await ok('GET', `/school/students/${en.customerId}`);
    assert.equal(card.parentPhone, '+998905556677');
    const e = card.enrollments[0];
    assert.deepEqual(e.charges.map((c: any) => c.amount).sort((a: number, b: number) => a - b), [prevCharge.amount, curCharge.amount].sort((a, b) => a - b));
    assert.equal(e.balance, -(prevCharge.amount + curCharge.amount));
    // Брат с тем же телефоном родителя — отдельный ученик
    const brother = await ok('POST', '/school/enrollments', { groupId: other.id, joinedOn: thisMonth, student: { name: 'Бек', parentPhone: '+998905556677' } });
    assert.notEqual(brother.customerId, en.customerId);
    assert.equal((await ok('GET', '/school/students?q=5556677')).length, 2, 'поиск по телефону родителя');
    assert.deepEqual((await ok('GET', '/school/students?q=азиз')).map((x: any) => x.name), ['Азиз'], 'поиск по имени (без цифр)');
    assert.equal((await ok('GET', '/school/students?q=дилноза')).length, 1, 'поиск по имени родителя');
    assert.equal((await ok('GET', '/school/students?q=%25')).length, 0, '% в поиске — обычный символ');

    // Оплата — только при открытой смене, в долг не пишется
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const before = await ok('GET', '/reports?period=today', undefined, owner);
    const paid = await ok('POST', `/school/enrollments/${en.enrollmentId}/pay`, { payments: [{ method: 'cash', amount: curCharge.amount + 50_000 }] });
    assert.equal(paid.balance, 50_000 - prevCharge.amount);
    assert.equal((await api('POST', `/school/enrollments/${en.enrollmentId}/pay`, { payments: [] })).status, 400);
    const after = await ok('GET', '/reports?period=today', undefined, owner);
    assert.equal(after.cash.tuition - (before.cash.tuition ?? 0), curCharge.amount + 50_000, 'оплата обучения — в кассе и в выручке');
    assert.equal(after.directions.tuitionRevenue - (before.directions.tuitionRevenue ?? 0), curCharge.amount + 50_000);

    // Должники: Азиз должен за прошлый месяц, Бек — за текущий
    let debtors = await ok('GET', '/school/debtors');
    assert.equal(debtors.find((d: any) => d.enrollmentId === en.enrollmentId).debt, prevCharge.amount - 50_000);
    assert.equal(debtors.find((d: any) => d.enrollmentId === brother.enrollmentId).parentPhone, '+998905556677');
    // Болел полмесяца — прошлый месяц вручную в ноль: долга больше нет, переплата 50 000
    card = await ok('GET', `/school/students/${en.customerId}`);
    const prevRow = card.enrollments[0].charges.find((c: any) => c.month === prevMonth.slice(0, 7));
    assert.equal((await api('PUT', `/school/charges/${prevRow.id}`, { amount: 0, note: '' })).status, 400, 'причина обязательна');
    assert.equal((await ok('PUT', `/school/charges/${prevRow.id}`, { amount: 0, note: 'Болел' })).balance, 50_000);
    debtors = await ok('GET', '/school/debtors');
    assert.equal(debtors.some((d: any) => d.enrollmentId === en.enrollmentId), false);

    // Учитель: видит свою группу и занятия, денег и чужих групп не видит
    const groupsT = await ok('GET', '/school/groups', undefined, tToken);
    assert.ok(groupsT.some((x: any) => x.id === group.id) && !groupsT.some((x: any) => x.id === other.id), 'только свои группы');
    assert.equal((await api('GET', '/school/students', undefined, tToken)).status, 403);
    assert.equal((await api('GET', `/school/groups/${other.id}`, undefined, tToken)).status, 403);
    assert.equal((await api('POST', '/school/enrollments/' + en.enrollmentId + '/pay', { payments: [{ method: 'cash', amount: 1000 }] }, tToken)).status, 403);
    // Последнее занятие по расписанию (Пн/Ср/Пт) не позже сегодняшнего дня
    let lessonDate = today;
    while (!MWF.includes(bill.weekday(lessonDate))) lessonDate = new Date(Date.parse(`${lessonDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const day = await ok('GET', `/school/lessons?date=${lessonDate}`, undefined, tToken);
    assert.ok(day.lessons.some((l: any) => l.groupId === group.id) && !day.lessons.some((l: any) => l.groupId === other.id));
    assert.equal(day.lessons[0].held, false);
    const sheet = await ok('GET', `/school/groups/${group.id}/lesson?date=${lessonDate}`, undefined, tToken);
    assert.equal(sheet.roster.length, 1);
    assert.equal(sheet.roster[0].balance, null, 'учителю баланс ученика не показывается');

    // Пропуск — родителю в Telegram (родитель привязал свой номер в боте)
    const tgLib = await import('./core/telegram/index.js');
    const sent: any[] = [];
    tgLib.setTelegramSender(async (method, body) => {
      sent.push({ method, body });
      return { ok: true, result: {} };
    }, 'tillo_test_bot');
    try {
      await pool.query(`INSERT INTO telegram_links (chat_id, tg_user_id, phone, first_name) VALUES (9901, 9901, '+998905556677', 'Дилноза') ON CONFLICT DO NOTHING`);
      const future = new Date(Date.parse(`${today}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
      assert.equal((await api('POST', `/school/groups/${group.id}/attendance`, { date: future, marks: [] }, tToken)).status, 400, 'будущее не отметить');
      assert.equal((await api('POST', `/school/groups/${other.id}/attendance`, { date: lessonDate, marks: [] }, tToken)).status, 403, 'чужую группу не отметить');
      const marked = await ok('POST', `/school/groups/${group.id}/attendance`, { date: lessonDate, topic: 'Reading', marks: [{ enrollmentId: en.enrollmentId, status: 'absent' }] }, tToken);
      assert.equal(marked.notified, 1);
      assert.match(String(sent.find((x) => x.method === 'sendMessage')?.body.text), /Азиз не пришёл\(а\) на занятие «IELTS вечер»/);
      // Повторная отметка того же пропуска второй раз не пишет
      sent.length = 0;
      assert.equal((await ok('POST', `/school/groups/${group.id}/attendance`, { date: lessonDate, topic: 'Reading', marks: [{ enrollmentId: en.enrollmentId, status: 'absent' }] }, tToken)).notified, 0);

      // Напоминание об оплате раз в месяц: Бек должен за текущий месяц — родителю одно сообщение
      assert.deepEqual(await ok('GET', '/school/settings', undefined, owner), { remindDay: 5, notifyAbsent: true, botUsername: 'tillo_test_bot' });
      assert.equal((await api('PUT', '/school/settings', { remindDay: 31, notifyAbsent: true }, owner)).status, 400);
      await ok('PUT', '/school/settings', { remindDay: 1, notifyAbsent: true }, owner);
      const noon = new Date(`${today}T07:00:00Z`);
      sent.length = 0;
      await tgLib.telegramTick(noon);
      const reminders = sent.filter((x) => x.method === 'sendMessage' && /Напоминаем об оплате/.test(String(x.body.text)));
      assert.equal(reminders.length, 1);
      assert.match(String(reminders[0].body.text), /Бек — «IELTS утро»/);
      sent.length = 0;
      await tgLib.telegramTick(noon);
      assert.equal(sent.filter((x) => /Напоминаем об оплате/.test(String(x.body?.text))).length, 0, 'второй раз за месяц не напоминает');

      // Родитель в боте: «📚 Учёба» — дети, расписание и сколько к оплате
      const hook = (text: string) =>
        fetch(base + '/telegram/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': tgLib.webhookSecret() },
          body: JSON.stringify({ update_id: 2, message: { message_id: 2, chat: { id: 9901, type: 'private' }, from: { id: 9901, first_name: 'Дилноза' }, text } }),
        });
      sent.length = 0;
      await hook('📚 Учёба');
      const screen = String(sent.find((x) => x.method === 'sendMessage')?.body.text);
      assert.match(screen, /Азиз<\/b> — «IELTS вечер»/);
      assert.match(screen, /Бек<\/b> — «IELTS утро»/);
      assert.match(screen, /пропустил\(а\) 1/);
      assert.match(screen, /К оплате: <b>/);

      // Сообщения о пропусках можно выключить
      await ok('PUT', '/school/settings', { remindDay: 0, notifyAbsent: false }, owner);
      sent.length = 0;
      assert.equal((await ok('POST', `/school/groups/${group.id}/attendance`, { date: lessonDate, marks: [{ enrollmentId: en.enrollmentId, status: 'present' }] }, tToken)).notified, 0);
      assert.equal((await ok('POST', `/school/groups/${group.id}/attendance`, { date: lessonDate, marks: [{ enrollmentId: en.enrollmentId, status: 'absent' }] }, tToken)).notified, 0, 'выключено — не пишет');
    } finally {
      tgLib.setTelegramSender(null, null);
    }
    const cardG = await ok('GET', `/school/groups/${group.id}?month=${lessonDate.slice(0, 7)}`);
    assert.equal(cardG.marks[en.enrollmentId][lessonDate], 'absent');
    assert.equal(cardG.dates.find((d: any) => d.date === lessonDate).held, true);
    assert.equal((await ok('GET', `/school/lessons?date=${lessonDate}`)).lessons.find((l: any) => l.groupId === group.id).marks.absent, 1);

    // Зарплата учителя: 50 000 за проведённое занятие
    const pay = await rpc(owner).payroll.list({ month: lessonDate.slice(0, 7) });
    const row = pay.rows.find((r) => r.userId === teacher.id)!;
    assert.equal(row.lessons, 1);
    assert.equal(row.commission, 50_000);

    // Ушёл сегодня: текущий месяц — по доле занятий, переплату вернули из кассы
    const left = await ok('POST', `/school/enrollments/${en.enrollmentId}/leave`, { leftOn: today });
    const curLeft = bill.monthCharge(600_000, g, { joinedOn, leftOn: today }, thisMonth);
    assert.equal(left.balance, curCharge.amount + 50_000 - (curLeft?.amount ?? 0));
    assert.equal((await api('POST', `/school/enrollments/${en.enrollmentId}/refund`, { amount: left.balance + 1000, method: 'cash' }, admin)).status, 400);
    assert.equal((await api('POST', `/school/enrollments/${en.enrollmentId}/refund`, { amount: 1000, method: 'cash' })).status, 403, 'кассир центра возврат не делает');
    assert.equal((await ok('POST', `/school/enrollments/${en.enrollmentId}/refund`, { amount: left.balance, method: 'cash' }, admin)).balance, 0);
    const summary = await ok('GET', '/school/summary');
    assert.equal(summary.students, 1, 'остался только Бек');
    assert.ok(summary.debt >= 500_000 * 0 && summary.debtors >= 1);

    // Группу с учениками не закрыть; курс с группами — тоже
    assert.equal((await api('POST', `/school/groups/${other.id}/archive`, {}, owner)).status, 409);
    assert.equal((await api('POST', `/school/courses/${course.id}/archive`, {}, owner)).status, 409);
    // Таблицы центра не видны роли приложения вне бизнеса
    assert.equal((await appPool.query('SELECT * FROM school_groups')).rowCount, 0);
    // Без направления раздел закрыт
    await setModules(['stations', 'bar', 'shifts', 'expenses']);
    assert.equal((await api('GET', '/school/groups', undefined, owner)).status, 403);
  });

  test('сотрудник без денежных прав не видит деньги: долги клиентов, смену, продажи, онлайн-оплаты', async () => {
    const login = async (u: string, pw: string) =>
      (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: pw }) })).json()).token;
    await ok('POST', '/users', { username: 'waiter-audit', password: 'waiter-pass-9', fullName: 'Официант', role: 'waiter' }, admin);
    const waiter = await login('waiter-audit', 'waiter-pass-9');
    const cu = await ok('POST', '/customers', { name: 'Должник Аудит', phone: '+998 90 111 22 99' }, owner);
    await ok('PUT', `/customers/${cu.id}`, { name: 'Должник Аудит', personalLimit: 500_000 }, owner);
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });

    const mine = (await ok('GET', '/customers?q=Должник Аудит', undefined, owner))[0];
    assert.equal(mine.personalLimit, 500_000);
    const seen = (await ok('GET', '/customers?q=Должник Аудит', undefined, waiter))[0];
    assert.equal(seen.name, 'Должник Аудит', 'выбрать клиента по имени официант может');
    assert.equal(seen.personalLimit, null);
    assert.equal(seen.debt, 0);
    assert.equal((await api('GET', `/customers/${cu.id}`, undefined, waiter)).status, 403, 'карточка с долгом и историей — нет');

    const cur = (await rpc(waiter).shifts.current()).shift;
    assert.ok(cur, 'что смена открыта — видно');
    assert.equal(cur.expectedCash, undefined, 'деньги смены — нет');
    assert.equal(cur.cashStart, undefined);
    await assert.rejects(rpc(waiter).shifts.get({ id: cur.id }), rpcFails(403));
    for (const path of ['/sales', '/online-payments']) assert.equal((await api('GET', path, undefined, waiter)).status, 403, path);
    await assert.rejects(rpc(waiter).club.sessions.history({}), rpcFails(403));
    assert.equal((await api('POST', '/online-payments', { amount: 5000 }, waiter)).status, 403);

    // Кривые параметры — ошибка запроса, а не сервера
    await assert.rejects(rpc(owner).shifts.list({ limit: -5 }), rpcFails(400, 'VALIDATION', 'limit'));
    await assert.rejects(rpc(owner).audit.list({ limit: -1 }), rpcFails(400, 'VALIDATION', 'limit'));
    for (const path of ['/customers?limit=-1', '/products/top?limit=-1', '/sales?limit=-1']) {
      assert.ok((await api('GET', path, undefined, owner)).status < 500, path);
    }
    assert.equal((await api('POST', '/customers', { name: 'Нуль\u0000байт' }, owner)).status < 500, true);
  });

  test('тестовая онлайн-оплата сама выключается через сутки — продлить можно повторным сохранением', async () => {
    await ok('PUT', '/integrations/online', { provider: 'test' }, owner);
    assert.equal((await ok('GET', '/online-payments/config')).on, true);
    const v = (await ok('GET', '/integrations', undefined, owner)).online;
    assert.ok(v.testUntil && new Date(v.testUntil).getTime() > Date.now() + 23 * 3_600_000);
    await pool.query(`UPDATE integrations SET updated_at = now() - interval '25 hours' WHERE kind = 'online'`);
    assert.equal((await ok('GET', '/online-payments/config')).on, false);
    assert.equal((await api('POST', '/online-payments', { amount: 5000 })).data.code, 'ONLINE_OFF', 'тестовая оплата больше не выставляется');
    const off = (await ok('GET', '/integrations', undefined, owner)).online;
    assert.equal(off.isActive, false);
    assert.ok(off.testUntil, 'видно, что сутки теста прошли');
    await ok('PUT', '/integrations/online', { provider: 'test' }, owner);
    assert.equal((await ok('GET', '/online-payments/config')).on, true, 'сохранили ещё раз — снова на сутки');
    await ok('DELETE', '/integrations/online', undefined, owner);
  });

  test('публичная оплата: тестовую страницу с одного адреса часто не открыть, уведомления провайдеров не режутся', async () => {
    // Уведомления Payme/Click: 80 подряд с одного адреса — ни одного отказа по лимиту (отказ может отменить платёж)
    for (let i = 0; i < 80; i++) assert.equal((await api('POST', '/public/pay/payme/hook/AAAAAAAAAAAAAAAAAAAAAAAA', {})).status, 404);
    let limited = false;
    for (let i = 0; i < 80; i++) {
      const r = await api('GET', '/public/pay/test/AAAAAAAAAAAAAAAAAAAAAAAA');
      if (r.status === 429) {
        limited = true;
        assert.equal(r.data.code, 'RATE_LIMIT');
        break;
      }
      assert.equal(r.status, 404);
    }
    assert.equal(limited, true);
  });

  test('длинная сессия не закрывается без подтверждения суммы', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const free = (await rpc().club.stations.list()).find((x) => x.isActive && !x.activeSession)!;
    const s = await rpc().club.sessions.start({ stationId: free.id });
    await age(s.id, 6 * 60 + 5);
    const amount = (await rpc().club.sessions.preview({ id: s.id })).totalAmount;
    const body = { settlement: { payments: [{ method: 'cash' as const, amount }] } };
    const no = await asApi(rpc().club.sessions.close({ ...body, id: s.id }));
    assert.equal(no.status, 400);
    assert.equal(no.data.code, 'LONG_SESSION');
    assert.equal((await rpc().club.stations.list()).find((x) => x.id === free.id)?.activeSession?.id, s.id, 'сессия всё ещё идёт');
    const yes = await rpc().club.sessions.close({ id: s.id, ...body, longConfirmed: true });
    assert.equal(yes.totalAmount, amount);
  });

  test('гостиница: номера и сезонные цены заводят владелец и администратор, ресепшн (кассир) — нет', async () => {
    const oldModules: string[] = (await ok('GET', '/auth/me', undefined, owner)).modules;
    await setModules([...new Set([...oldModules, 'hotel'])]);
    try {
      const season = { name: 'Праздники', startsOn: '2027-03-20', endsOn: '2027-03-25', nightlyRate: 400000 };
      assert.equal((await asApi(rpc().hotel.rooms.create({ name: 'Права-К', nightlyRate: 100000 }))).status, 403, 'кассир не меняет номера и цены');
      assert.equal((await asApi(rpc().hotel.seasons.save(season))).status, 403);
      // Владелец, который сам открыл гостиницу, настраивает её без администратора
      const room = await rpc(owner).hotel.rooms.create({ name: 'Права-В', nightlyRate: 100000 });
      await rpc(owner).hotel.seasons.save(season);
      await rpc(admin).hotel.rooms.create({ name: 'Права-А', nightlyRate: 100000 });
      // Работа ресепшна у кассира осталась: бронь в новом номере
      const board = await rpc().hotel.board();
      await rpc().hotel.stays.create({ roomId: room.id, guestName: 'Проверка прав', arrivesOn: board.today, departsOn: new Date(Date.parse(`${board.today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) });
    } finally {
      await setModules(oldModules);
    }
  });
  test('родные маршруты Fastify отвечают как Express: заголовки, ETag и 304, ошибки тела, вход и права', async () => {
    const { NATIVE_ROUTES } = await import('./server.js');
    assert.ok(NATIVE_ROUTES.some(([p]) => p === '/api/users'), 'сотрудники — на родных маршрутах');
    const headers = { Authorization: `Bearer ${owner}` };
    const r1 = await fetch(base + '/users', { headers });
    assert.equal(r1.status, 200);
    for (const h of ['content-security-policy', 'permissions-policy', 'x-server-now', 'x-request-id']) assert.ok(r1.headers.get(h), h);
    assert.equal(r1.headers.get('cache-control'), 'no-store');
    assert.equal(r1.headers.get('content-type'), 'application/json; charset=utf-8');
    const tag = r1.headers.get('etag')!;
    assert.match(tag, /^W\/"/);
    // Как клиент: fetch с If-None-Match сам добавил бы Cache-Control: no-cache, и сервер ответил бы целиком
    const r2 = await fetch(base + '/users', { headers: { ...headers, 'If-None-Match': tag, 'Cache-Control': 'max-age=0' } });
    assert.equal(r2.status, 304);
    assert.equal(await r2.text(), '');
    // Тело — как express.json: битый JSON и не объект — 400, слишком большое — 413, пустое — пустой объект
    const put = (body: string, type = 'application/json') =>
      fetch(base + '/trust/settings', { method: 'PUT', headers: { ...headers, 'Content-Type': type }, body }).then(async (r) => ({ status: r.status, data: await r.json() }));
    assert.deepEqual(await put('{bad'), { status: 400, data: { error: 'Неверный JSON' } });
    assert.deepEqual(await put('5'), { status: 400, data: { error: 'Неверный JSON' } });
    assert.deepEqual(await put(`{"a":"${'x'.repeat(210 * 1024)}"}`), { status: 413, data: { error: 'Слишком большой запрос' } });
    // Вход и права — те же проверки: без токена 401, без права 403
    assert.equal((await fetch(base + '/users')).status, 401);
    assert.equal((await api('GET', '/users', undefined, operator)).data.code, 'FORBIDDEN');
  });

  /**
   * Проверка безопасности А1: все адреса API собираются из самого приложения. Новый адрес без проверки входа или новая таблица без
   * защиты строк (RLS) роняют тест — оставить их незамеченными нельзя.
   */
  test('безопасность: каждый адрес API без входа отвечает 401, кроме явного списка открытых', async () => {
    const routes: Array<{ method: string; path: string }> = [];
    const native = (await import('./http/native.js')).listNativeRoutes((await import('./server.js')).NATIVE_ROUTES);
    for (const r of native) routes.push({ method: r.method, path: r.path });
    // Серверные функции (http/rpc.ts): POST /api/rpc/<модуль>/<функция>; открытая — только через openFn и сюда, в OPEN
    const { listProcedures } = await import('@tillo/rpc/server');
    for (const p of listProcedures((await import('./server-fns.js')).SERVER_FNS)) routes.push({ method: 'POST', path: `/api/rpc/${p.path.join('/')}` });
    const api = routes.filter((r) => r.path.startsWith('/api/'));
    assert.ok(api.length > 100, `найдено адресов: ${api.length}`);

    /** Открытые по замыслу (точные адреса): вход, регистрация, привязка устройств по коду, публичное меню и оплата по ссылке, Telegram. Новый открытый адрес — только осознанно, сюда */
    const OPEN = new Set([
      'GET /api/health/',
      'GET /api/health/db',
      'POST /api/auth/login',
      'POST /api/auth/logout',
      'GET /api/signup/',
      'POST /api/signup/',
      'POST /api/devices/pair',
      'POST /api/club-app/pair',
      'POST /api/telegram/webhook',
      'POST /api/rpc/cafe/menu/guest',
      'GET /api/public/pay/test/:token(^[A-Za-z0-9_-]{20,40}$)',
      'POST /api/public/pay/test/:token(^[A-Za-z0-9_-]{20,40}$)/pay',
      'POST /api/public/pay/test/:token(^[A-Za-z0-9_-]{20,40}$)/decline',
      'POST /api/public/pay/:provider(^[A-Za-z]{2,20}$)/hook/:token(^[A-Za-z0-9_-]{20,64}$)',
    ]);
    const open: string[] = [];
    const bad: string[] = [];
    for (const r of api) {
      const path = r.path.replace(/:[A-Za-z]+(\([^)]*\))?/g, '1').replace(/\/\*$/, '/x');
      const res = await fetch(`http://127.0.0.1:${new URL(base).port}${path}`, { method: r.method, headers: { 'Content-Type': 'application/json' }, body: r.method === 'GET' ? undefined : '{}' });
      if (res.status === 401 || res.status === 403) continue;
      const label = `${r.method} ${r.path} → ${res.status}`;
      (OPEN.has(`${r.method} ${r.path}`) ? open : bad).push(label);
    }
    assert.deepEqual(bad, [], `адреса без проверки входа:\n${bad.join('\n')}`);
    assert.equal(open.length, OPEN.size, 'каждый открытый адрес из списка существует и отвечает без входа (лишние — убрать из списка)');
  });

  test('безопасность: у каждой таблицы с business_id включена и принудительна защита строк, а роль приложения видит только свой бизнес', async () => {
    const tables = (
      await pool.query<{ t: string; rls: boolean; forced: boolean; policies: string }>(
        `SELECT c.relname AS t, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
                (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname)::text AS policies
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r'
           AND EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'business_id')
         ORDER BY 1`,
      )
    ).rows;
    assert.ok(tables.length > 40, `таблиц с business_id: ${tables.length}`);
    const weak = tables.filter((x) => !x.rls || Number(x.policies) === 0).map((x) => x.t);
    assert.deepEqual(weak, [], `таблицы без защиты строк: ${weak.join(', ')}`);

    // Правила защиты действуют и на запись: у каждого правила «для всех действий» есть проверка новой строки (WITH CHECK)
    const noCheck = (await pool.query(`SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND cmd = 'ALL' AND with_check IS NULL`)).rows.map((r) => r.tablename);
    assert.deepEqual(noCheck, [], `правила без проверки записи: ${noCheck.join(', ')}`);
    // Живая проверка записи: бизнес 1 не вставит строку от имени другого бизнеса и не изменит его строки
    const other = (await pool.query(`SELECT id FROM businesses WHERE id <> 1 ORDER BY id LIMIT 1`)).rows[0].id as number;
    const otherStation = (await pool.query(`INSERT INTO stations (business_id, name, zone, hourly_rate, sort_order) VALUES ($1, 'Чужой стол записи', 'X', 1000, 99) RETURNING id`, [other])).rows[0].id as number;
    const { withBusinessContext: inBusiness } = await import('./db/pool.js');
    await assert.rejects(
      inBusiness(1, () => appPool.query(`INSERT INTO stations (business_id, name, zone, hourly_rate, sort_order) VALUES ($1, 'Подсунутый', 'X', 1000, 1)`, [other])),
      /row-level security/,
    );
    const changed = await inBusiness(1, async () => (await appPool.query(`UPDATE stations SET name = 'Взломан' WHERE id = $1`, [otherStation])).rowCount);
    const removed = await inBusiness(1, async () => (await appPool.query(`DELETE FROM stations WHERE id = $1`, [otherStation])).rowCount);
    assert.deepEqual([changed, removed], [0, 0]);
    assert.equal((await pool.query(`SELECT name FROM stations WHERE id = $1`, [otherStation])).rows[0].name, 'Чужой стол записи');

    // Роль приложения в контексте бизнеса 1 видит ровно свои строки в каждой таблице (там, где у других бизнесов что-то есть)
    const { withBusinessContext } = await import('./db/pool.js');
    const leaks: string[] = [];
    for (const { t } of tables) {
      const all = Number((await pool.query(`SELECT count(*) AS n FROM "${t}" WHERE business_id <> 1`)).rows[0].n);
      if (!all) continue;
      const seen = await withBusinessContext(1, async () => Number((await appPool.query(`SELECT count(*) AS n FROM "${t}" WHERE business_id <> 1`)).rows[0].n));
      if (seen) leaks.push(`${t}: видно чужих строк ${seen}`);
    }
    assert.deepEqual(leaks, [], leaks.join('\n'));
  });
  test('безопасность: бизнес B не читает по номерам объекты бизнеса A ни по одному GET-адресу с номером', async () => {
    const gets: string[] = [];
    const native = (await import('./http/native.js')).listNativeRoutes((await import('./server.js')).NATIVE_ROUTES);
    for (const r of native) if (r.method === 'GET') gets.push(r.path);
    const byId = gets.filter((g) => g.startsWith('/api/') && /:[A-Za-z]*id\b/i.test(g) && !/\/public\//.test(g));
    // Серверные функции, которые читают по номеру: поле входа id или …Id (номер визита, клиента, проживания)
    const { listProcedures } = await import('@tillo/rpc/server');
    const idKey = (k: string) => k === 'id' || /Id$/.test(k);
    const fnsById = listProcedures((await import('./server-fns.js')).SERVER_FNS).filter((p) => p.read && !p.meta.open && p.inputKeys.some(idKey));
    assert.ok(byId.length + fnsById.length > 20, `адресов и функций с номером: ${byId.length} + ${fnsById.length}`);

    // Чужой бизнес B: свой владелец, те же включённые модули, что у бизнеса A
    const bId = (await pool.query(`SELECT id FROM businesses WHERE id <> 1 ORDER BY id LIMIT 1`)).rows[0]?.id;
    assert.ok(bId, 'нужен второй бизнес');
    const bcrypt = (await import('bcryptjs')).default;
    const alienUser = (await pool.query<{ username: string }>(`UPDATE users SET password_hash = $2, is_active = TRUE WHERE business_id = $1 AND role = 'owner' RETURNING username`, [bId, await bcrypt.hash('secret1', 4)])).rows[0].username;
    await pool.query(`UPDATE business_settings SET modules = (SELECT modules FROM business_settings WHERE business_id = 1) WHERE business_id = $1`, [bId]);
    await pool.query(`UPDATE businesses SET status = 'active' WHERE id = $1`, [bId]);
    const loginRes = await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: alienUser, password: 'secret1' }) })).json();
    const alien = loginRes.token as string;
    assert.ok(alien, `владелец чужого бизнеса вошёл: ${JSON.stringify(loginRes)}`);

    const empty = (v: unknown) => v === null || (Array.isArray(v) ? v.length === 0 : typeof v === 'object' ? Object.keys(v as object).length === 0 : false);
    const get = async (path: string, token: string) => {
      const r = await fetch(`http://127.0.0.1:${new URL(base).port}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      const text = await r.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* не JSON (файлы, документы) — сравниваем текстом */
      }
      return { status: r.status, json, text };
    };
    const leaks: string[] = [];
    const throttled: string[] = [];
    let compared = 0;
    for (const route of byId) {
      for (let id = 1; id <= 30; id++) {
        const path = route.replace(/:[A-Za-z]*id\b(\([^)]*\))?/gi, String(id)).replace(/:[A-Za-z]+(\([^)]*\))?/g, '1');
        if (/\/(download|file|raw|print|export)\b/.test(path)) continue;
        const a = await get(path, owner);
        if (a.status === 429) throttled.push(path);
        if (a.status !== 200) continue;
        if (!empty(a.json)) compared++;
        const b = await get(path, alien);
        if (b.status === 429) throttled.push(path);
        if (b.status === 200 && !empty(b.json) && b.text === a.text) leaks.push(path);
      }
    }
    // Те же проверки для функций: номер — в каждое поле-номер входа; ответ-файл сравнивается содержимым
    const callFn = async (path: string[], input: Record<string, number>, token: string) => {
      let fnc: any = rpc(token);
      for (const k of path) fnc = fnc[k];
      try {
        const out = await fnc(input);
        return { ok: true, text: out instanceof Blob ? await out.text() : JSON.stringify(out), out };
      } catch (e) {
        if ((e as RpcFailure).status === 429) throttled.push(path.join('.'));
        return { ok: false, text: '', out: null };
      }
    };
    for (const p of fnsById) {
      for (let id = 1; id <= 30; id++) {
        const input = Object.fromEntries(p.inputKeys.filter(idKey).map((k) => [k, id]));
        const a = await callFn(p.path, input, owner);
        if (!a.ok) continue;
        if (!empty(a.out) && a.text !== '') compared++;
        const b = await callFn(p.path, input, alien);
        if (b.ok && !empty(b.out) && b.text === a.text) leaks.push(`rpc.${p.path.join('.')}(${JSON.stringify(input)})`);
      }
    }
    assert.ok(compared > 30, `проверка не пустая: у владельца A найдено объектов — ${compared}`);
    assert.deepEqual(throttled, [], 'проверку не должен был остановить ограничитель запросов');
    assert.deepEqual([...new Set(leaks)], [], `чужой бизнес получил те же данные:\n${[...new Set(leaks)].join('\n')}`);
  });
  test('безопасность: матрица прав — роль без нужного права получает 403 на каждом адресе, а адреса без проверки права — в списке допустимых', async () => {
    const { ROLE_PRESETS } = await import('./core/lib/permissions.js');
    const { MODULES } = await import('./catalog/directions.js');
    const routes: Array<{ method: string; path: string; perms: string[] | null }> = [];
    const native = (await import('./http/native.js')).listNativeRoutes((await import('./server.js')).NATIVE_ROUTES);
    for (const r of native) routes.push({ method: r.method, path: r.path, perms: r.perms });
    const api = routes.filter((r) => r.path.startsWith('/api/'));

    // Все модули включены — иначе проверка права упрётся в «модуль выключен» раньше времени
    const oldModules = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...MODULES]);
    const bcrypt = (await import('bcryptjs')).default;
    const hash = await bcrypt.hash('secret1', 4);
    try {
      const tokens: Record<string, string> = {};
      const perms: Record<string, string[]> = {};
      for (const role of Object.keys(ROLE_PRESETS).filter((r) => r !== 'superadmin' && r !== 'owner')) {
        await pool.query(`INSERT INTO users (business_id, username, password_hash, full_name, role) VALUES (1, $1, $2, $1, $3) ON CONFLICT DO NOTHING`, [`perm_${role}`, hash, role]);
        const res = await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: `perm_${role}`, password: 'secret1' }) })).json();
        assert.ok(res.token, `роль ${role} вошла: ${JSON.stringify(res)}`);
        tokens[role] = res.token;
        perms[role] = (await ok('GET', '/auth/me', undefined, res.token)).permissions;
      }
      const port = new URL(base).port;
      const bad: string[] = [];
      let checked = 0;
      for (const r of api.filter((x) => x.perms)) {
        for (const [role, token] of Object.entries(tokens)) {
          const has = r.perms!.some((p) => perms[role].includes(p));
          if (has) continue;
          const path = r.path.replace(/:[A-Za-z]+(\([^)]*\))?/g, '1');
          const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: r.method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: r.method === 'GET' ? undefined : '{}' });
          checked++;
          if (res.status !== 403) bad.push(`${role}: ${r.method} ${r.path} → ${res.status} (нужно одно из: ${r.perms!.join(', ')})`);
        }
      }
      // Панель платформы — только суперадмину: даже владелец бизнеса получает 403 на каждом её адресе
      for (const r of api.filter((x) => x.path.startsWith('/api/platform'))) {
        const path = r.path.replace(/:[A-Za-z]+(\([^)]*\))?/g, '1');
        const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: r.method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner}` }, body: r.method === 'GET' ? undefined : '{}' });
        checked++;
        if (res.status !== 403) bad.push(`owner: ${r.method} ${r.path} → ${res.status} (только суперадмин)`);
      }
      assert.ok(checked > 300, `проверок «роль × адрес»: ${checked}`);
      assert.deepEqual(bad, [], bad.join('\n'));

      // Себестоимость товаров видна только тем, кто ведёт товары и отчёты: у роли без этих прав — нули
      const cost = (rows: Array<{ costPrice: number }>) => rows.map((p) => p.costPrice);
      assert.ok(cost(await ok('GET', '/products', undefined, owner)).some((c) => c > 0), 'владелец видит себестоимость');
      for (const role of Object.keys(tokens)) {
        const seen = cost(await ok('GET', '/products', undefined, tokens[role]));
        const sees = perms[role].some((p) => ['bar.manage', 'reports.view', 'shop.manage'].includes(p));
        assert.equal(seen.some((c) => c > 0), sees, `роль ${role}: себестоимость ${sees ? 'видна' : 'скрыта'}`);
      }

      // Адреса, где вход есть, а права на действие не требуется: список — для разбора и осознанных исключений
      const open = api.filter((r) => !r.perms && !/^\/api\/(public|signup|devices\/pair|club-app\/pair|telegram\/webhook|auth\/(login|logout))/.test(r.path) && !/^\/api\/health/.test(r.path));
      console.log(`# адресов без проверки права (только вход): ${open.length}\n${open.map((r) => `# ${r.method} ${r.path}`).join('\n')}`);
    } finally {
      await setModules(oldModules);
    }
  });
  test('безопасность: неверные пароли по логину — короткая пауза, а не долгая блокировка; успех и время сбрасывают счёт', async () => {
    const { loginPauseSeconds } = await import('./core/auth/auth.service.js');
    assert.deepEqual([1, 4, 5, 6, 7, 8, 20].map(loginPauseSeconds), [0, 0, 30, 60, 120, 300, 300]);
    const bcrypt = (await import('bcryptjs')).default;
    await pool.query(`INSERT INTO users (business_id, username, password_hash, full_name, role) VALUES (1, 'pause_user', $1, 'Пауза', 'operator')`, [await bcrypt.hash('right-pass-1', 4)]);
    const login = async (password: string) => {
      const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'Pause_User', password }) });
      return { status: r.status, data: (await r.json()) as any };
    };
    const row = async () => (await pool.query(`SELECT failed_logins, locked_until, last_failed_at FROM users WHERE username = 'pause_user'`)).rows[0];
    for (let i = 0; i < 5; i++) assert.equal((await login('wrong')).status, 401);
    // Пятая неудача — пауза около 30 секунд; правильный пароль в паузу тоже ждёт, при этом ожидание — секунды, не минуты
    const paused = await login('right-pass-1');
    assert.equal(paused.status, 429);
    assert.equal(paused.data.code, 'LOCKED');
    assert.match(paused.data.error, /\d+ сек\./);
    const left = ((await row()).locked_until as Date).getTime() - Date.now();
    assert.ok(left > 0 && left <= 31_000, `пауза ${left} мс`);
    // Попытки во время паузы счёт не увеличивают (чужой не продлит её, нажимая снова)
    assert.equal((await row()).failed_logins, 5);
    // Пауза прошла: правильный пароль входит и всё сбрасывает
    await pool.query(`UPDATE users SET locked_until = now() - interval '1 second' WHERE username = 'pause_user'`);
    assert.equal((await login('right-pass-1')).status, 200);
    assert.deepEqual([(await row()).failed_logins, (await row()).locked_until, (await row()).last_failed_at], [0, null, null]);
    // Следующая неудача после паузы — дольше (счёт не сброшен, пока не было успеха или 30 минут тишины)
    await pool.query(`UPDATE users SET failed_logins = 5, last_failed_at = now(), locked_until = NULL WHERE username = 'pause_user'`);
    assert.equal((await login('wrong')).status, 401);
    const second = await row();
    assert.equal(second.failed_logins, 6);
    assert.ok(((second.locked_until as Date).getTime() - Date.now()) > 40_000, 'вторая пауза около минуты');
    // Старые неудачи забываются: через час тишины опечатка снова «первая»
    await pool.query(`UPDATE users SET failed_logins = 4, last_failed_at = now() - interval '1 hour', locked_until = NULL WHERE username = 'pause_user'`);
    assert.equal((await login('wrong')).status, 401);
    assert.deepEqual([(await row()).failed_logins, (await row()).locked_until], [1, null]);
  });
  test('живые данные: поток /api/live — событие после успешного изменения, ошибка — без события, досылка после обрыва', async () => {
    type Frame = { event: string; id?: string; data?: { topics?: string[] } };
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const until = async (cond: () => boolean, what: string, ms = 3000) => {
      const t0 = Date.now();
      while (!cond()) {
        if (Date.now() - t0 > ms) throw new Error(`не дождались: ${what}`);
        await sleep(20);
      }
    };
    const openLive = async (token: string, lastId?: string) => {
      const ac = new AbortController();
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (lastId) headers['Last-Event-ID'] = lastId;
      const res = await fetch(base + '/live', { headers, signal: ac.signal });
      const frames: Frame[] = [];
      if (res.ok) {
        void (async () => {
          const reader = res.body!.getReader();
          const dec = new TextDecoder();
          let buf = '';
          try {
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              buf += dec.decode(value, { stream: true });
              let i: number;
              while ((i = buf.indexOf('\n\n')) >= 0) {
                const block = buf.slice(0, i);
                buf = buf.slice(i + 2);
                const f: Frame = { event: 'message' };
                let any = false;
                for (const line of block.split('\n')) {
                  if (!line || line.startsWith(':')) continue;
                  const at = line.indexOf(':');
                  const [k, v] = [line.slice(0, at), line.slice(at + 1).replace(/^ /, '')];
                  if (k === 'event') f.event = v;
                  if (k === 'id') f.id = v;
                  if (k === 'data') f.data = JSON.parse(v);
                  any = true;
                }
                if (any) frames.push(f);
              }
            }
          } catch {
            /* закрыли сами */
          }
        })();
      }
      return { res, frames, close: () => ac.abort() };
    };

    // Без входа — 401, как у всех адресов
    const anon = await fetch(base + '/live');
    assert.equal(anon.status, 401);

    const a = await openLive(admin);
    assert.equal(a.res.status, 200);
    assert.match(a.res.headers.get('content-type') ?? '', /^text\/event-stream/);
    // Поток не сжимается и не копится в буфере (сжатие видит no-transform)
    assert.equal(a.res.headers.get('content-encoding'), null);
    assert.match(a.res.headers.get('cache-control') ?? '', /no-transform/);

    // Ошибка проверки (400) — событий нет
    assert.equal((await api('POST', '/products', { name: '' }, admin)).status, 400);
    await sleep(400);
    assert.equal(a.frames.length, 0, 'неуспешный запрос не сообщает экранам');

    // Успешное создание — тема модуля адреса
    const prod = await ok('POST', '/products', { name: 'Живой товар', price: 7000 }, admin);
    await until(() => a.frames.length === 1, 'событие о товаре');
    assert.equal(a.frames[0].event, 'change');
    assert.ok(a.frames[0].data!.topics!.includes('products'), JSON.stringify(a.frames[0]));
    const firstId = a.frames[0].id!;
    assert.match(firstId, /^[0-9a-f]{8}\.\d+$/);

    // Смена цены пишется в журнал действий — тема audit; второй экран того же бизнеса тоже получает
    const b = await openLive(owner);
    const full = (await ok('GET', '/products', undefined, admin)).find((x: { id: number }) => x.id === prod.id);
    await ok('PUT', `/products/${prod.id}`, { ...full, price: 7500 }, admin);
    await until(() => a.frames.length === 2 && b.frames.length === 1, 'событие о смене цены');
    assert.deepEqual(a.frames[1].data!.topics, ['audit', 'products']);
    assert.deepEqual(b.frames[0], a.frames[1]);

    // Обрыв: пока экрана нет, прошло изменение — при подключении с последним номером оно досылается
    a.close();
    await ok('POST', '/products', { name: 'Без экрана', price: 1000 }, admin);
    await sleep(400);
    const again = await openLive(admin, firstId);
    await until(() => again.frames.length === 2 && b.frames.length === 2, 'досылка пропущенного');
    assert.deepEqual(again.frames.map((f) => f.id), b.frames.map((f) => f.id));
    // Номер с другого запуска сервера — reset: экран перечитывает всё
    const stale = await openLive(admin, '00000000.5');
    await until(() => stale.frames.length === 1, 'reset');
    assert.equal(stale.frames[0].event, 'reset');

    // Чтение (GET) событий не порождает
    const before = b.frames.length;
    await ok('GET', '/products', undefined, admin);
    await sleep(400);
    assert.equal(b.frames.length, before);

    // Модуль пишет расход другого модуля (аванс из «Зарплаты») — экраны «Расходов» тоже узнают; отмена — тоже
    const opId = (await pool.query(`SELECT id FROM users WHERE username = 'op'`)).rows[0].id;
    const month = new Date().toISOString().slice(0, 7);
    const adv = await rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'advance', amount: 1000, method: 'card' });
    await until(() => b.frames.length === before + 1, 'событие об авансе');
    assert.ok(b.frames[before].data!.topics!.includes('payroll') && b.frames[before].data!.topics!.includes('expenses'), JSON.stringify(b.frames[before]));
    await rpc(owner).payroll.voidEntry({ id: adv.id });
    await until(() => b.frames.length === before + 2, 'событие об отмене аванса');
    assert.ok(b.frames[before + 1].data!.topics!.includes('expenses'), JSON.stringify(b.frames[before + 1]));

    for (const s of [b, again, stale]) s.close();
  });
});
