import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Db } from '../../src/db.js';
import { Hall } from '../../src/hall.js';
import * as keys from '../../src/keys.js';
import { signedText } from '../../src/license.js';
import { releaseText } from '../../src/updates.js';
import { fakeSite, licenseKeys, type Site } from '../../src/site.fake.js';
import { MIN, SEED, clock, random, ready, root, rustKassa, send, type Ask } from './twins.js';

/**
 * Обмен с сайтом на двух кассах (учебник, глава 55). У каждой — свой подставной сайт с одними и теми же бедами: ломается адрес,
 * не доходит ответ, отзывается ключ, приходит прайс с ошибкой. Совпасть должно всё: ответы кассиру, порядок запросов к сайту и
 * каждое поле в них. Повторить набор — SEED=…
 */

const STEPS = Number(process.env.STEPS ?? 500);
const DAY = 86_400_000;
const pem = (k: typeof licenseKeys) => k.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const releases = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const signed = (text: string, k = licenseKeys) => sign('sha256', Buffer.from(text), { key: k.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
const license = (o: { app?: number; pcs?: number; days?: number; at?: number; state?: string; other?: boolean } = {}) => {
  const at = o.at ?? clock.t;
  const payload = JSON.stringify({ v: 1, businessId: 7, app: o.app ?? 1, pcs: o.pcs ?? 40, issuedAt: new Date(at).toISOString(), until: new Date(at + (o.days ?? 7) * DAY).toISOString(), state: o.state ?? 'paid' });
  return { payload, signature: signed(signedText(payload), o.other ? releases : licenseKeys) };
};
/** Номера у касс свои — сверяем, что они на месте */
const bare = (v: unknown) => JSON.parse(JSON.stringify(v ?? null).replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g, '*').replace(/http:\/\/127\.0\.0\.1:\d+/g, 'сайт'));

const sites: Site[] = [];
after(async () => {
  for (const s of sites) await s.close();
});

async function linkedPair(name: string, pcs: number, o: { live?: boolean; everyMs?: number; heartbeatMs?: number } = {}) {
  const [a, b] = [await fakeSite(() => clock.t), await fakeSite(() => clock.t)];
  sites.push(a, b);
  const opts = { ...o, licenseKey: pem(licenseKeys), releaseKey: pem(releases) };
  const k = await ready(name, pcs, [{ ...opts, url: a.url }, { ...opts, url: b.url }]);
  const each = (f: (s: Site) => void) => [a, b].forEach(f);
  let code = 0;
  let heard = 0;
  const both = async (ask: Ask) => {
    const out = await k.both(ask);
    const [want, got] = [a, b].map((s) => bare(s.heard.slice(heard).map(({ call, body }) => ({ call, body }))));
    assert.deepEqual(got, want, `SEED=${SEED}: сайт услышал другое после ${ask.method} ${ask.path} ${JSON.stringify(ask.body) ?? ''}`);
    heard = a.heard.length;
    return out;
  };
  const pair = () => {
    const c = String(++code).padStart(6, '0');
    each((s) => s.codes.set(c, `key-${c}`.padEnd(43, 'a')));
    return both({ method: 'POST', path: '/api/cloud/pair', as: 'admin', body: { code: c } });
  };
  const sync = () => both({ method: 'POST', path: '/api/cloud/sync', as: 'admin' });
  return { ...k, a, b, each, both, pair, sync };
}

test('ключи проверки подписей в кассах одинаковые', () => {
  const rust = readFileSync(fileURLToPath(new URL('../src/keys.rs', import.meta.url)), 'utf8');
  const of = (n: string) => new RegExp(`pub const ${n}: &str = "([^"]*)"`).exec(rust)![1].replaceAll('\\n', '\n');
  assert.deepEqual([of('LICENSE'), of('RELEASE')], [keys.LICENSE_PUBLIC_KEY, keys.RELEASE_PUBLIC_KEY]);
});

test('случайные дни: беды сайта, деньги, гости — обе кассы говорят сайту одно и то же', async () => {
  const r = random(SEED * 7 + 1);
  const { int, pick, chance } = r;
  const k = await linkedPair('days', 4);
  const { each, both, pair, sync, node, rust, a } = k;
  const post = (path: string, body?: unknown, as = 'admin') => both({ method: 'POST', path, as, body });
  await post('/api/shift/open', { cashStart: 1000 });
  await post('/api/guests', { name: 'Бек', phone: '901234567', login: 'bek', pin: '1234' });
  await post('/api/guests', { name: 'Лола' });
  await pair();
  each((s) => {
    s.products = [{ id: 5, name: 'Кола', price: 8000, category: 'Напитки', trackStock: true, stock: 100 }];
    s.staff.set('tillo', { password: 'tillo-1', userId: 31, name: 'Из Tillo', role: 'operator', version: '1' });
  });
  const live = async () => ((await send(node, { method: 'GET', path: '/api/hall', as: 'admin' })).body.pcs as any[] ?? []).filter((p) => p.session).map((p) => p.session.id);
  let topup = 700;
  const steps: Array<[number, () => Promise<unknown>]> = [
    [10, sync],
    [14, () => post('/api/sessions', { pcId: int(1, 4), guestName: pick(['Азиз', 'я'.repeat(80), '']), guestId: chance(0.4) ? int(1, 2) : undefined, purchase: { mode: 'time', minutes: 60 }, payment: { [pick(['cash', 'card', 'balance'])]: 12_000 } })],
    [2, () => post('/api/sessions', { pcId: int(1, 4), payment: {} })],
    [4, async () => post(`/api/sessions/${pick([...(await live()), 99])}/stop`, pick([{}, { refundTo: 'cash' }, { payment: { cash: 200 } }]))],
    [5, () => post(`/api/guests/${int(1, 2)}/topup`, { payment: { cash: pick([5000, 20_000]), card: pick([0, 1000]) }, note: pick(['', 'щедрый']) })],
    [2, () => post(`/api/guests/${int(1, 2)}/payout`, { amount: 1000, method: 'cash' })],
    [3, () => post('/api/bar/sales', { items: [{ productId: 5, qty: int(1, 3) }], payment: { cash: 8000 * int(1, 3) }, guestId: chance(0.3) ? 1 : undefined })],
    [2, () => post('/api/shift/close', { cashCounted: pick([0, 50_000]), note: pick(['', 'пересчитал']) }).then(() => post('/api/shift/open', { cashStart: 0 }))],
    [3, () => post(`/api/guests/${int(1, 2)}/online-topup`, { amount: pick([1000, 20_000]) }).then(([n]) => n.body.id && (topup = n.body.id))],
    [3, () => both({ method: 'GET', path: `/api/online-topups/${pick([topup, 700, 5])}`, as: 'operator' })],
    [3, async () => each((s) => { for (const t of s.online.values()) if (t.status === 'pending' && t.id % 3 !== 0) t.status = 'paid'; })],
    [1, async () => each((s) => s.online.clear())],
    [1, async () => { const brand = chance(0.3) ? null : { mark: String(int(1, 9)), accent: pick(['#1fa3a3', '#f2605c', 'red']), logo: null }; each((s) => (s.brand = brand)); }],
    [3, async () => { const [path, code] = [pick(['/topups', '/sessions', '/shifts', '/bar-sales', '/heartbeat', '/pcs', '/online-topups', 'GET /staff', '/license', '/credit', 'GET /products']), pick([500, 400, 404])]; each((s) => s.broken.set(path, code)); }],
    [4, async () => each((s) => s.broken.clear())],
    [2, async () => { const down = chance(0.4); each((s) => (s.down = down)); }],
    [1, async () => { const lose = chance(0.5); each((s) => (s.loseAnswer = lose)); }],
    [2, async () => { const odd = chance(0.5); each((s) => (s.rejectIf = odd ? (x) => (x.cash > 9000 ? 'Много наличных' : null) : null)); }],
    [2, () => post('/api/cloud/retry')],
    [2, async () => { const v = (a.prices?.version ?? 0) + 1; const [rate, many] = [pick([10_000, 12_000, -1]), int(0, 1)]; each((s) => (s.prices = { version: v, tariffs: [{ zone: '', hourlyRate: rate, bands: [] }], packages: [{ key: 'night-0001', name: 'Ночь', zone: '', minutes: 480, untilMinute: null, price: 40_000, saleFrom: null, saleTo: null }].slice(0, many) })); }],
    [2, async () => { const l = license(pick([{}, { app: 9 }, { other: true }, { pcs: 5 }, { days: -1 }, { at: clock.t - 3 * DAY }, { state: 'free' }])); each((s) => (s.license = chance(1) ? l : null)); }],
    [1, async () => { const limit = pick([0, 30_000]); each((s) => (s.credit = [...s.balances.keys()].slice(0, 1).map((extId) => ({ extId, level: 'Свой', limit })))); }],
    [1, async () => { const [v, on] = [String(int(1, 3)), chance(0.7)]; each((s) => (on ? s.staff.set('tillo', { password: `tillo-${v}`, userId: 31, name: 'Из Tillo', role: 'operator', version: v }) : s.staff.delete('tillo'))); }],
    [2, () => post('/api/login', { login: pick(['tillo', 'Tillo ', 'kassir', 'кто']), password: pick(['tillo-1', 'tillo-2', 'kassir-1']) }, undefined as never)],
    [0.7, async () => each((s) => s.keys.clear())],
    [1.5, pair],
    [0.4, () => post('/api/cloud/unlink')],
    [0.7, () => post('/api/cloud/pair', { code: '999999' })],
    [0.7, () => post('/api/pcs', { name: `ПК ${int(5, 40)}`, zone: 'VIP' })],
    [0.7, async () => { each((s) => (s.guests = [{ extId: 'site-1', name: 'С сайта', balance: 7000 }])); await post('/api/cloud/guests'); }],
    [1, async () => { const on = chance(0.8); each((s) => (s.onlineOn = on)); }],
    [6, async () => { const ms = pick([MIN, 20 * MIN, 70 * MIN, chance(0.1) ? 3 * DAY : MIN]); clock.t += ms; await Promise.all([node.forward(ms), rust.forward(ms)]); }],
    [5, () => both({ method: 'GET', path: pick(['/api/cloud', '/api/hall', '/api/guests', '/api/bar', '/api/staff', '/api/journal', '/api/license', '/api/shifts', '/api/sessions']), as: 'admin' })],
  ];
  const enter = async () => {
    for (const [who, login, password] of [['admin', 'boss', 'boss-pass'], ['operator', 'kassir', 'kassir-1']]) {
      const [n, q] = await both({ method: 'POST', path: '/api/login', body: { login, password } });
      [node.tokens[who], rust.tokens[who]] = [n.body.token, q.body.token];
    }
  };
  const total = steps.reduce((s, [w]) => s + w, 0);
  for (let i = 0; i < STEPS; i++) {
    let left = r.rnd() * total;
    await steps.find(([w]) => (left -= w) < 0)![1]();
    // Вход — на 16 часов
    if (i % 12 === 11) await enter();
  }
  // Сайт поправился — у обеих касс уходит всё
  await enter();
  each((s) => {
    (s.down = s.loseAnswer = false), (s.rejectIf = null);
    s.broken.clear();
  });
  each((s) => {
    s.license = license({ at: clock.t + 1000 });
    s.brand = null;
    s.prices = { version: 1000, tariffs: [{ zone: '', hourlyRate: 12_000, bands: [] }], packages: [] };
  });
  await pair();
  // Напоследок — по одному каждого вида: в любом наборе сайт получает всё
  const hour = 60 * MIN;
  const go = async () => ((clock.t += hour), await Promise.all([node.forward(hour), rust.forward(hour)]));
  await go();
  await post('/api/shift/open', { cashStart: 0 });
  await post('/api/guests/2/topup', { payment: { cash: 5000 } });
  for (const id of await live()) {
    const { toPay } = (await send(node, { method: 'GET', path: `/api/sessions/${id}/stop`, as: 'admin' })).body;
    await post(`/api/sessions/${id}/stop`, { payment: { cash: toPay } });
  }
  await post('/api/sessions', { pcId: 1, purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 }, ignoreBooking: true });
  await post('/api/bar/sales', { items: [{ productId: 5, qty: 1 }], payment: { cash: 8000 } });
  await go();
  await post('/api/shift/close', { cashCounted: 0 });
  await post('/api/cloud/retry');
  for (const path of ['/api/cloud', '/api/hall', '/api/guests', '/api/bar', '/api/staff', '/api/journal', '/api/license']) await both({ method: 'GET', path, as: 'admin' });
  const count = (s: Site) => [s.sessions.size, s.topups.size, s.shifts.size, s.barSales.size];
  assert.deepEqual(count(k.b), count(a));
  console.log(`сайт услышал запросов: ${a.heard.length}, сессий ${a.sessions.size}, пополнений ${a.topups.size}, смен ${a.shifts.size}, продаж бара ${a.barSales.size}`);
  assert.ok(count(a).every((n) => n > 0), 'сайт получил всё');
  const left = (await both({ method: 'GET', path: '/api/cloud', as: 'admin' }))[0].body;
  assert.deepEqual([left.pending, left.rejected, left.lastError], [0, 0, null]);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 4000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(15)) if (await ok()) return;
  assert.fail(`не дождались: ${what}`);
}

describe('особые случаи', () => {
  test('постоянное подключение: обмен идёт через него, сайт говорит сам — деньги на балансе без опроса', async () => {
    const k = await linkedPair('live', 1, { live: true, everyMs: 60_000, heartbeatMs: 60_000 });
    const get = (i: number, path: string) => send([k.node, k.rust][i], { method: 'GET', path, as: 'admin' });
    k.each((s) => (s.sockets = true));
    await k.pair();
    for (const [i, s] of [k.a, k.b].entries()) {
      await send([k.node, k.rust][i], { method: 'POST', path: '/api/cloud/sync', as: 'admin' });
      await until(`касса ${i}: подключение`, async () => (await get(i, '/api/cloud')).body.live === true, 9000);
      await send([k.node, k.rust][i], { method: 'POST', path: '/api/shift/open', as: 'admin', body: { cashStart: 0 } });
      await send([k.node, k.rust][i], { method: 'POST', path: '/api/guests', as: 'admin', body: { name: 'Бек' } });
      const t = (await send([k.node, k.rust][i], { method: 'POST', path: '/api/guests/1/online-topup', as: 'admin', body: { amount: 20_000 } })).body;
      assert.equal(t.status, 'pending');
      const before = s.calls.length;
      s.online.get(t.id)!.status = 'paid';
      s.tell({ online: { on: true, title: 'Т', test: true }, onlineTopupsPaid: 1, pricesVersion: 0 });
      await until(`касса ${i}: деньги`, async () => (await get(i, '/api/guests/1')).body.guest.balance === 20_000);
      assert.ok(s.online.get(t.id)!.applied, 'сайт знает, что зачислено');
      assert.ok(s.calls.slice(before).includes('GET /online-topups'));
      // Кассу отключили на сайте — узнаёт сразу и забывает ключ
      s.keys.clear();
      s.kick(4401);
      await until(`касса ${i}: отключена`, async () => (await get(i, '/api/cloud')).body.revoked === true);
      const c = (await get(i, '/api/cloud')).body;
      assert.deepEqual([c.linked, c.live, c.lastError], [false, false, 'Кассу отключили на сайте — подключите её заново новым кодом']);
    }
  });

  test('обрыв посреди вызова: «нет связи», очередь цела и уходит обычным запросом', async () => {
    const k = await linkedPair('cut', 1, { live: true, everyMs: 60_000 });
    k.each((s) => (s.sockets = true));
    await k.pair();
    for (const [i, s] of [k.a, k.b].entries()) {
      const kassa = [k.node, k.rust][i];
      const ask = (method: string, path: string, body?: unknown) => send(kassa, { method, path, as: 'admin', body });
      await ask('POST', '/api/cloud/sync');
      await until(`касса ${i}: подключение`, async () => (await ask('GET', '/api/cloud')).body.live === true, 9000);
      await ask('POST', '/api/shift/open', { cashStart: 0 });
      await ask('POST', '/api/guests', { name: 'Бек' });
      await ask('POST', '/api/guests/1/topup', { payment: { cash: 5000 } });
      s.down = true;
      const st = (await ask('POST', '/api/cloud/sync')).body;
      assert.deepEqual([st.lastError, st.pending], ['Нет связи с сайтом', 1]);
      s.down = false;
      s.sockets = false;
      await until(`касса ${i}: дошло`, async () => ((await ask('POST', '/api/cloud/sync')).body.pending === 0), 6000);
      assert.equal(s.topups.size, 1, 'и ровно один раз');
    }
  });

  test('подключили к другому бизнесу посреди обмена: прежний брошен, новый сайт получает всё с начала', async () => {
    const k = await linkedPair('relink', 2);
    await k.pair();
    for (const [i, s] of [k.a, k.b].entries()) {
      const kassa = [k.node, k.rust][i];
      const ask = (path: string, body?: unknown) => send(kassa, { method: 'POST', path, as: 'admin', body });
      s.slowMs = 200;
      s.keys.delete('key-000001'.padEnd(43, 'a'));
      const old = ask('/api/cloud/sync');
      // И вход сотрудника — тоже прежним ключом: его отказ новому подключению не указ
      const login = send(kassa, { method: 'POST', path: '/api/login', body: { login: 'tillo', password: 'x' } });
      await sleep(40);
      s.slowMs = 0;
      s.codes.set('777777', 'key-777'.padEnd(43, 'b'));
      const st = (await ask('/api/cloud/pair', { code: '777777' })).body;
      await Promise.all([old, login]);
      await sleep(250);
      const now = (await send(kassa, { method: 'GET', path: '/api/cloud', as: 'admin' })).body;
      assert.deepEqual([st.linked, now.linked, now.revoked, now.lastError], [true, true, false, null], `касса ${i}`);
      const fresh = s.heard.filter((c) => c.key.endsWith('b')).map((c) => c.call);
      assert.ok(fresh.includes('PUT /pcs') && fresh.includes('POST /heartbeat'), `касса ${i}: ${fresh.join(', ')}`);
    }
  });

  test('лицензия: срок, предупреждение, конец — новых не сажаем, идущие идут; часы, ушедшие вперёд, не запирают', async () => {
    const k = await linkedPair('license', 3);
    const post = (path: string, body?: unknown) => k.both({ method: 'POST', path, as: 'admin', body });
    const go = async (ms: number) => {
      clock.t += ms;
      await Promise.all([k.node.forward(ms), k.rust.forward(ms)]);
      for (const kassa of [k.node, k.rust]) kassa.tokens.admin = (await send(kassa, { method: 'POST', path: '/api/login', body: { login: 'boss', password: 'boss-pass' } })).body.token;
    };
    const state = async () => (await k.both({ method: 'GET', path: '/api/license', as: 'admin' }))[1].body.state;
    await post('/api/shift/open', { cashStart: 0 });
    assert.equal(await state(), 'none');
    k.each((s) => (s.license = license({ pcs: 3 })));
    await k.pair();
    assert.equal(await state(), 'ok');
    assert.equal((await post('/api/pcs', { name: 'Лишний' }))[1].body.code, 'LICENSE_PCS');
    await post('/api/pcs/import', { text: 'ПК 50\nПК 51', dryRun: false });
    await go(5.5 * DAY);
    assert.equal(await state(), 'warn');
    await post('/api/sessions', { pcId: 1, payment: {} });
    await go(2 * DAY);
    assert.equal(await state(), 'expired');
    assert.equal((await post('/api/sessions', { pcId: 2, payment: {} }))[1].body.code, 'LICENSE_EXPIRED');
    await k.both({ method: 'GET', path: '/api/sessions/1/stop', as: 'admin' });
    // Гость садится сам: новую сессию — нет
    await post('/api/guests', { name: 'Бек', login: 'bek', pin: '1234' });
    await post('/api/guests/1/topup', { payment: { cash: 50_000 } });
    for (const kassa of [k.node, k.rust]) assert.equal((await kassa.sims.get(2)!.login('bek', '1234')).code, 'LICENSE_EXPIRED');
    // Часы ушли на годы и вернулись: новая лицензия снова действует
    await go(3000 * DAY);
    await go(-3000 * DAY);
    assert.equal(await state(), 'expired');
    k.each((s) => (s.license = license()));
    await k.sync();
    assert.equal(await state(), 'ok');
  });

  test('кассу отключили от сайта: неделю работает, подключили обратно — продолжает, хоть и позже', async () => {
    const k = await linkedPair('alone', 2);
    const post = (path: string, body?: unknown) => k.both({ method: 'POST', path, as: 'admin', body });
    const state = async () => (await k.both({ method: 'GET', path: '/api/license', as: 'admin' }))[1].body;
    const go = async (ms: number) => {
      clock.t += ms;
      await Promise.all([k.node.forward(ms), k.rust.forward(ms)]);
      for (const kassa of [k.node, k.rust]) kassa.tokens.admin = (await send(kassa, { method: 'POST', path: '/api/login', body: { login: 'boss', password: 'boss-pass' } })).body.token;
      k.each((s) => (s.license = license()));
    };
    const sells = async (pcId: number) => (await post('/api/sessions', { pcId, purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 } }))[1].body.code ?? 'ок';
    await post('/api/shift/open', { cashStart: 0 });
    k.each((s) => (s.license = license()));
    await k.pair();
    await post('/api/cloud/unlink');
    await go(3 * DAY);
    assert.deepEqual([(await state()).state, await sells(1)], ['warn', 'ок']);
    // На третий день подключили обратно — снова полный срок
    await k.pair();
    assert.equal((await state()).state, 'ok');
    // Отключил владелец на сайте: то же самое
    k.each((s) => s.keys.clear());
    await k.sync();
    await go(6.9 * DAY);
    assert.deepEqual([(await state()).state, await sells(1)], ['warn', 'ок']);
    await go(DAY);
    assert.deepEqual([(await state()).state, await sells(2)], ['expired', 'LICENSE_EXPIRED']);
    // Подключили позже недели — продажа включилась сразу, гости и деньги на месте
    await k.pair();
    assert.deepEqual([(await state()).state, await sells(2)], ['ok', 'ок']);
    // Сайт без ключа подписи лицензий не выдаёт — касса работает как раньше
    k.each((s) => (s.license = null));
    await k.sync();
    assert.equal((await state()).state, 'none');
  });

  test('выпуск программы ПК: раздаётся только подписанный и целый, файл — только компьютеру зала', async () => {
    const k = await linkedPair('updates', 1);
    const exe = Buffer.from('MZ'.repeat(5000));
    const put = (name: string, m: object, file: Buffer | null = exe) => {
      for (const who of ['node', 'rust']) {
        const dir = join(root, `updates-${who}.updates`);
        writeFileSync(join(dir, `${name}.release.json`), JSON.stringify(m));
        if (file) writeFileSync(join(dir, `${name}.exe`), file);
      }
    };
    const sha256 = createHash('sha256').update(exe).digest('hex');
    const made = (version: string, more: object = {}, key = releases) => ({ product: 'pc', version, file: `${version}.exe`, size: exe.length, sha256, notes: 'Правки', signature: signed(releaseText({ version, sha256, size: exe.length }), key), ...more });
    put('1.9.0', made('1.9.0'));
    put('1.10.0', made('1.10.0'));
    put('1.11.0', made('1.11.0', {}, licenseKeys));
    put('1.12.0', made('1.12.0'), Buffer.from('XX'.repeat(5000)));
    put('1.13.0', made('1.13.0', { file: '../1.9.0.exe' }));
    put('1.14.0', made('1.14.0'), null);
    for (const who of ['node', 'rust']) writeFileSync(join(root, `updates-${who}.updates`, 'мусор.release.json'), '{');
    const [list] = await k.both({ method: 'GET', path: '/api/updates', as: 'admin' });
    assert.deepEqual(list.body.releases.filter((r: any) => r.ok).map((r: any) => r.version), ['1.10.0', '1.9.0']);
    const roll = (version: unknown, auto = true) => k.both({ method: 'PUT', path: '/api/updates/rollout', as: 'admin', body: { version, auto } });
    for (const bad of ['1.11.0', '1.12.0', '9.9.9', 'x', undefined]) await roll(bad);
    await roll('1.10.0');
    for (const kassa of [k.node, k.rust]) {
      const [sim] = kassa.sims.values();
      await sim.until(() => sim.state?.update?.version === '1.10.0');
      const load = (version: string, key: string) =>
        new Promise<[number, Buffer]>((resolve) => {
          request({ port: kassa.port, host: '127.0.0.1', path: `/api/pc-update/${version}`, headers: { 'x-pc-key': key } }, (res) => {
            const parts: Buffer[] = [];
            res.on('data', (c) => parts.push(c)).on('end', () => resolve([res.statusCode!, Buffer.concat(parts)]));
          }).end();
        });
      const [status, file] = await load('1.10.0', sim.key!);
      assert.deepEqual([status, file.equals(exe)], [200, true]);
      assert.deepEqual([(await load('1.10.0', 'x'.repeat(43)))[0], (await load('1.9.0', sim.key!))[0]], [401, 404]);
    }
    await roll(null);
    await k.both({ method: 'GET', path: '/api/journal', as: 'admin' });
  });

  test('фирменный стиль: цвет и логотип доходят до экранов одинаково, файл — по ключу компьютера', async () => {
    const k = await linkedPair('brand', 1);
    await k.pair();
    const [png, page] = [Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(300_000, 1)]), Buffer.from('<svg/>')];
    const of = (b: Buffer) => ({ hash: createHash('sha256').update(b).digest('hex').slice(0, 16), data: b.toString('base64') });
    const good = of(png);
    const look = (accent: string, logo: ReturnType<typeof of> | null, mark = `${accent}-${logo?.hash ?? ''}`) => ({ mark, accent, logo });
    const looks: Array<[ReturnType<typeof look> | null, unknown]> = [
      [look('#1fa3a3', good), { accent: '#1fa3a3', logo: good.hash }],
      [look('#f2605c', of(page)), { accent: '#f2605c', logo: '' }],
      [look('#f2605c', { ...good, hash: '1'.repeat(16) }), { accent: '#f2605c', logo: '' }],
      [look('#f2605c', { ...good, data: '%%' }, 'порча'), { accent: '#f2605c', logo: '' }],
      [look('#F2605C', good), { accent: '#f2605c', logo: '' }],
      [null, null],
      [look('#1fa3a3', good), { accent: '#1fa3a3', logo: good.hash }],
    ];
    for (const [brand, want] of looks) {
      k.each((s) => (s.brand = brand));
      await k.sync();
      for (const kassa of [k.node, k.rust]) {
        const [sim] = kassa.sims.values();
        await sim.until(() => JSON.stringify(sim.state?.brand) === JSON.stringify(want));
      }
    }
    for (const kassa of [k.node, k.rust]) {
      const [sim] = kassa.sims.values();
      const load = (hash: string, key: string) =>
        new Promise<[number, Buffer]>((resolve) => {
          request({ port: kassa.port, host: '127.0.0.1', path: `/api/pc-logo/${hash}`, headers: { 'x-pc-key': key } }, (res) => {
            const parts: Buffer[] = [];
            res.on('data', (c) => parts.push(c)).on('end', () => resolve([res.statusCode!, Buffer.concat(parts)]));
          }).end();
        });
      const [status, file] = await load(good.hash, sim.key!);
      assert.deepEqual([status, file.equals(png)], [200, true]);
      assert.deepEqual([(await load(good.hash, 'x'.repeat(43)))[0], (await load('1'.repeat(16), sim.key!))[0]], [401, 404]);
    }
    await k.both({ method: 'POST', path: '/api/cloud/unlink', as: 'admin' });
    for (const kassa of [k.node, k.rust]) {
      const [sim] = kassa.sims.values();
      await sim.until(() => sim.state?.brand === null);
    }
  });

  // Хранилище Windows отсюда не подменить: там доверие проверяет только отказ чужому сертификату
  test('шифрование: сертификату, которого система не знает, касса ключ не отдаёт', async () => {
    const hall = new Hall(new Db(':memory:'), { licenseKey: '' });
    const site = await fakeSite(() => clock.t, hall.tls);
    sites.push(site);
    site.sockets = true;
    const file = join(root, 'trust.pem');
    writeFileSync(file, hall.tls.cert);
    for (const trust of process.platform === 'win32' ? [undefined] : [undefined, file]) {
      const kassa = await rustKassa(`tls-${trust ? 'known' : 'strange'}`, { url: site.url, live: true, everyMs: 60_000, trust });
      const ask = (method: string, path: string, body?: unknown) => send(kassa, { method, path, as: 'admin', body });
      kassa.tokens.admin = (await ask('POST', '/api/setup', { clubName: 'A', login: 'boss', name: 'Ш', password: '123456' })).body.token;
      site.codes.set('111111', 'key-'.padEnd(43, 'a'));
      const heard = site.heard.length;
      const paired = await ask('POST', '/api/cloud/pair', { code: '111111' });
      if (trust) {
        assert.equal(paired.body.linked, true, JSON.stringify(paired.body));
        await until('подключение wss', async () => (await ask('GET', '/api/cloud')).body.live === true);
      } else {
        assert.deepEqual([paired.status, paired.body.code, site.heard.length], [503, 'CLOUD_DOWN', heard]);
      }
    }
  });
});
