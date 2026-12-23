import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { site } from './app.ts';
import { slots, today, workDay } from './time.ts';

const HOUR = 3_600_000;
const tz = (s: string) => Date.parse(`${s}:00+05:00`);

test('свободное время: до брони, до закрытия за полночь, рабочий день после полуночи', () => {
  const day = workDay('2026-12-23', '12:00', '03:00');
  assert.equal(day.to - day.from, 15 * HOUR);
  assert.equal(today(tz('2026-12-24T01:30'), '12:00', '03:00'), '2026-12-23');
  assert.equal(today(tz('2026-12-24T03:00'), '12:00', '03:00'), '2026-12-24');
  const got = slots(day, [{ from: tz('2026-12-23T21:00'), to: tz('2026-12-23T23:00') }], tz('2026-12-23T19:10'));
  const at = (h: string, d = '2026-12-23') => got.find((s) => s.at === new Date(tz(`${d}T${h}`)).toISOString())?.hours;
  assert.equal(new Date(got[0].at).getTime(), tz('2026-12-23T19:30'));
  // До брони в 21:00 — час, впритык к ней начинать нельзя, после неё — до закрытия
  assert.deepEqual([at('19:30'), at('20:00'), at('20:30'), at('21:30'), at('23:00'), at('02:00', '2026-12-24'), at('02:30', '2026-12-24')], [1, 1, undefined, undefined, 4, 1, undefined]);
});

const KEY = 'tillo_secret';
let core: Server;
let web: Server;
let url = '';
const calls: Array<{ fn: string; headers: Record<string, unknown>; body: Record<string, unknown> }> = [];
let booking: { status: number; body: unknown } = { status: 200, body: { id: 1, customerName: 'Камила' } };

/** Ядро-двойник: отвечает так же, как настоящее, — с именами и телефонами, которые гостю знать незачем */
const station = (id: number, session: unknown = null) => ({ id, name: `Стол ${id}`, zone: 'Пул', icon: 'billiard', hourlyRate: 40_000, isActive: true, sortOrder: id, activeSession: session });
const ANSWERS: Record<string, unknown> = {
  '/club/stations/list': [station(1), station(2, { id: 9, remainingSeconds: 3600, customerName: 'Азиз', customerPhone: '+998935554433', totalAmount: 70_000 })],
  '/settings/business': { phone: '+998901112233', address: 'Ташкент', openTime: '00:00', closeTime: '00:00', bookingDaysAhead: 30, creditLimitReliable: 500_000 },
  '/settings/ratePlans/list': [],
  '/settings/packages/list': [],
  '/products/list': [{ name: 'Чай', price: 8_000, costPrice: 1_500, isActive: true, forSale: true, outOfStock: false, stockQty: 7 }],
  '/club/bookings/day': { rows: [] },
  '/session': { session: 'jwt.of.nodira', employee: { name: 'Нодира' } },
};

before(async () => {
  core = createServer((req, res) => {
    let text = '';
    req.on('data', (d) => (text += d)).on('end', () => {
      const fn = req.url!.replace('/api/v1', '');
      calls.push({ fn, headers: req.headers, body: JSON.parse(text) as Record<string, unknown> });
      const a = fn === '/club/bookings/save' ? booking : { status: ANSWERS[fn] === undefined ? 404 : 200, body: ANSWERS[fn] ?? { error: 'нет', code: 'NO_FUNCTION' } };
      res.writeHead(a.status, { 'content-type': 'application/json' }).end(JSON.stringify(a.body));
    });
  });
  await new Promise<void>((r) => core.listen(0, '127.0.0.1', r));
  web = site({ tilloUrl: `http://127.0.0.1:${(core.address() as AddressInfo).port}`, tilloKey: KEY, dist: '/nonexistent' });
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/api`;
});
after(() => (core.close(), web.close()));

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), ...headers }, body: JSON.stringify(body) });

test('гость видит столы и цены, но не чужие имена, деньги клуба и ключ', async () => {
  const text = await (await fetch(`${url}/hall`)).text();
  const hall = JSON.parse(text) as { tables: Array<{ free: boolean; freeAt: string | null }> };
  assert.deepEqual(hall.tables.map((t) => [t.free, !!t.freeAt]), [[true, false], [false, true]]);
  for (const secret of ['Азиз', '93555', '70000', '1500', '500000', 'stockQty', KEY]) assert.ok(!text.includes(secret), secret);
  // Сколько бы ни было гостей, ядро спрашиваем один раз
  const before = calls.length;
  await Promise.all(Array.from({ length: 20 }, () => fetch(`${url}/hall`)));
  assert.equal(calls.length, before);
});

test('бронь: занятое время — без имени того, кто его занял; пустые и выдуманные данные не проходят', async () => {
  const { days } = (await (await fetch(`${url}/hall`)).json()) as { days: string[] };
  const free = (await (await fetch(`${url}/slots?table=1&date=${days[1]}`)).json()) as Array<{ at: string }>;
  const b = { tableId: 1, date: days[1], at: free[3].at, hours: 2, name: 'Камила', phone: '+998 97 123-45-67' };
  const ok = await post('/book', b, { 'idempotency-key': 'same-key-1' });
  assert.deepEqual([ok.status, await ok.json()], [200, { ok: true }]);
  const sent = calls.at(-1)!;
  assert.deepEqual([sent.fn, sent.headers['idempotency-key'], sent.body.minutes, sent.body.phone], ['/club/bookings/save', 'same-key-1', 120, '+998971234567']);

  booking = { status: 409, body: { error: 'На это время уже бронь: 19:00–21:00, Азиз', code: 'BOOKING_OVERLAP' } };
  const taken = await post('/book', b);
  assert.deepEqual([taken.status, await taken.json()], [409, { code: 'TAKEN', error: 'Это время уже заняли. Выберите другое' }]);

  const n = calls.filter((c) => c.fn === '/club/bookings/save').length;
  assert.equal((await post('/book', { ...b, at: '2020-01-01T10:00:00.000Z' })).status, 409);
  assert.equal((await post('/book', { ...b, hours: 99 })).status, 409);
  assert.equal((await post('/book', { ...b, phone: '12' })).status, 400);
  assert.equal(calls.filter((c) => c.fn === '/club/bookings/save').length, n);
  // Завалить клуб бронями с одного адреса не выйдет
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await post('/book', b)).status);
  assert.equal(codes.at(-1), 429);
});

test('касса: без входа закрыта, вход хранит cookie, лишние функции не проходят', async () => {
  assert.equal((await fetch(`${url}/staff`)).status, 401);
  assert.equal((await post('/do/shifts/open', { cashStart: 0 })).status, 401);
  const login = await post('/login', { username: 'nodira', password: 'x' });
  const cookie = login.headers.get('set-cookie')!;
  assert.match(cookie, /^luza_session=jwt\.of\.nodira; Path=\/api; HttpOnly; SameSite=Strict/);
  assert.ok(!(await login.text()).includes('jwt'), 'вход страницам не виден');
  const me = { cookie: cookie.split(';')[0] };
  await post('/do/shifts/open', { cashStart: 0 }, me);
  assert.deepEqual([calls.at(-1)!.fn, calls.at(-1)!.headers['x-tillo-session']], ['/shifts/open', 'jwt.of.nodira']);
  const n = calls.length;
  for (const fn of ['/reports/full', '/customers/list', '/../../rpc/users/list']) assert.equal((await post(`/do${fn}`, {}, me)).status, 404, fn);
  // Форма с чужой страницы не умеет слать JSON — и не проходит
  assert.equal((await fetch(`${url}/do/shifts/open`, { method: 'POST', headers: { 'content-type': 'text/plain', ...me }, body: '{}' })).status, 415);
  assert.equal(calls.length, n);
});
