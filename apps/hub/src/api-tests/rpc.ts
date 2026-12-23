import assert from 'node:assert/strict';

import { base, pool, owner, admin, operator, productIds, setModules, test } from './kit.js';

/** Слой серверных функций: вход, права, ключ повтора, 304, офлайн */
export default function rpcTests() {

  test(40, 'офлайн-режим: ответ читающей функции помечен для service worker, изменяющей — нет', async () => {
    const call = (path: string, input: unknown) =>
      fetch(`${base}/rpc/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner}` }, body: JSON.stringify({ json: input }) });
    const read = await call('club/stations/list', {});
    assert.equal(read.status, 200);
    assert.equal(read.headers.get('X-Tillo-Read'), '1', 'читающая функция — копия ляжет в кэш экрана');
    const write = await call('pult/announcements/create', { text: 'Проверка метки' });
    assert.equal(write.status, 200);
    assert.equal(write.headers.get('X-Tillo-Read'), null, 'изменяющая — в кэш не попадает');
  });

  test(50, 'опрос функций без лишнего трафика: читающая с тем же ETag — 304 без тела, изменяющая — всегда целиком', async () => {
    const call = (path: string, input: unknown, etag?: string) =>
      fetch(`${base}/rpc/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner}`, ...(etag ? { 'If-None-Match': etag, 'Cache-Control': 'max-age=0' } : {}) },
        body: JSON.stringify({ json: input }),
      });
    const first = await call('settings/business', {});
    const tag = first.headers.get('etag')!;
    assert.ok(tag);
    const again = await call('settings/business', {}, tag);
    assert.equal(again.status, 304);
    assert.equal(await again.text(), '');
    // Другой вход — другой ответ и своя метка
    assert.equal((await call('customers/list', { q: 'zzz' }, tag)).status, 200);
    // Изменяющая функция с той же меткой не отвечает 304, даже если тело совпало бы
    const w1 = await call('pult/announcements/create', { text: 'Проверка 304' });
    const w2 = await call('pult/announcements/create', { text: 'Проверка 304 ещё' }, w1.headers.get('etag') ?? undefined);
    assert.equal(w2.status, 200);
  });

  test(60, 'ключ повтора: тот же запрос с тем же ключом не проводит продажу второй раз', async () => {
    const send = async (key: string, body: unknown) => {
      // Как экран: функция продажи с ключом повтора; ответ — в обёртке oRPC (успех — json, отказ — json.data)
      const res = await fetch(`${base}/rpc/sales/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${operator}`, 'Idempotency-Key': key },
        body: JSON.stringify({ json: body }),
      });
      const raw = (await res.json().catch(() => ({}))) as { json?: any };
      return { status: res.status, replayed: res.headers.get('Idempotent-Replayed'), data: res.ok ? raw.json : raw.json?.data };
    };
    const water = { items: [{ productId: productIds[2], qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 5000 }] } };
    const count = async () => Number((await pool.query(`SELECT count(*) FROM sales WHERE business_id = 1`)).rows[0].count);
    const before = await count();

    // Ответ не дошёл, кассир нажал ещё раз — тот же ответ, продажа одна
    const first = await send('key-sale-0001', water);
    assert.equal(first.status, 200, JSON.stringify(first.data));
    const again = await send('key-sale-0001', water);
    assert.equal(again.status, first.status);
    assert.equal(again.replayed, 'true');
    assert.deepEqual(again.data, first.data);
    assert.equal(await count(), before + 1);

    // Два нажатия одновременно: проведено одно, второе — «уже выполняется» или тот же ответ
    const both = await Promise.all([send('key-sale-0002', water), send('key-sale-0002', water)]);
    assert.deepEqual(both.map((r) => r.status).sort(), both.some((r) => r.status === 409) ? [200, 409] : [200, 200]);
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

    // Сервер упал, не успев запомнить ответ: строка «в работе» от прошлого запуска. Как было дело, знает отметка в транзакции продажи
    const crashed = (applied: boolean, age: string) =>
      pool.query(`UPDATE idempotency_keys SET status = NULL, response = NULL, boot = 'прошлый запуск', created_at = now() - $1::interval, applied_at = CASE WHEN $2 THEN applied_at END WHERE key = 'key-sale-0002'`, [age, applied]);
    assert.ok((await pool.query(`SELECT applied_at FROM idempotency_keys WHERE key = 'key-sale-0002'`)).rows[0].applied_at, 'продажа отметила свой ключ');
    // Только что — старый сервер при выкатке ещё может доделать: ждём
    await crashed(true, '5 seconds');
    assert.equal((await send('key-sale-0002', water)).data.code, 'IDEMPOTENCY_IN_PROGRESS');
    // Записалась — второй раз не проводим и говорим об этом
    await crashed(true, '1 minute');
    assert.equal((await send('key-sale-0002', water)).data.code, 'IDEMPOTENCY_APPLIED');
    assert.equal(await count(), before + 3);
    // Не записалась — повтор её проводит, и ровно один раз, сколько ни жми
    await crashed(false, '1 minute');
    const retry = await Promise.all([1, 2, 3].map(() => send('key-sale-0002', water)));
    assert.ok(retry.some((r) => r.status === 200) && retry.every((r) => r.status === 200 || r.data.code === 'IDEMPOTENCY_IN_PROGRESS'));
    assert.equal(await count(), before + 4);
    assert.equal((await send('key-sale-0002', water)).replayed, 'true');
  });

  test(70, 'серверные функции (oRPC): вход, модуль, права, вход данных, контекст бизнеса, ключ повтора, живые темы', async () => {
    const { fn, openFn } = await import('../http/rpc.js');
    const { createRpcClient } = await import('@tillo/rpc/client');
    const { z } = await import('zod');
    const { query } = await import('../db/pool.js');
    const liveLib = await import('../core/live/index.js');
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
    const { createServer } = await import('../server.js');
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
}
