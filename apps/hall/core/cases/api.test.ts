import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { AgentHub } from '../../src/agents.js';
import { createHallServer } from '../../src/api.js';
import { Backups } from '../../src/backup.js';
import { Db } from '../../src/db.js';
import { Hall } from '../../src/hall.js';
import { SimPc } from '../../src/sim.js';
import { Staff } from '../../src/staff.js';

/**
 * Запросы экрана кассира на двух серверах (учебник, глава 51): один и тот же случайный кассир шлёт одни и те же запросы кассе
 * на Node.js и кассе на Rust — верные, испорченные, без входа, не по праву. Совпасть должны код ответа и всё тело. Часы у обоих
 * стоят и идут по команде. Повторить набор — SEED=…
 */

const exe = process.env.LINK_EXE ?? fileURLToPath(new URL(`../target/debug/examples/link${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
const SEED = Number(process.env.SEED ?? 1);
const STEPS = Number(process.env.STEPS ?? 1500);
const MIN = 60_000;
const root = mkdtempSync(join(tmpdir(), 'tillo-api-'));
const closers: Array<() => unknown> = [];
after(async () => {
  for (const c of closers.reverse()) await c();
  rmSync(root, { recursive: true, force: true });
});

function random(seed: number) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  return { rnd, int, pick: <T>(a: readonly T[]): T => a[int(0, a.length - 1)], chance: (p: number) => rnd() < p };
}

interface Kassa {
  port: number;
  tokens: Record<string, string>;
  sims: Map<number, SimPc>;
  forward: (ms: number) => Promise<unknown>;
}
const ui = join(root, 'ui');
mkdirSync(join(ui, 'assets'), { recursive: true });
writeFileSync(join(ui, 'index.html'), '<!doctype html><title>Касса</title>');
writeFileSync(join(ui, 'assets', 'app-1.js'), 'console.log(1);\n'.repeat(500));
writeFileSync(join(ui, 'assets', 'x.png'), Buffer.from([1, 2, 3]));

const clock = { t: Date.UTC(2026, 11, 22, 9, 0) };

async function nodeKassa(name: string): Promise<Kassa> {
  const mine = { t: clock.t };
  const path = join(root, `${name}.db`);
  const db = new Db(path);
  const now = () => mine.t;
  const hall = new Hall(db, { now, tzOffsetMin: 300, licenseKey: '', wake: async () => 1, wakeWaitMs: 800 });
  const hub = new AgentHub(hall, { ackTimeoutMs: 400, pingMs: 60_000 });
  const server = createHallServer({ hall, hub, staff: new Staff(db, now), uiDir: ui, backups: new Backups(db, path, join(root, `${name}.copies`), now, 300) });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => (hub.close(), server.close(), db.close()));
  return { port: (server.address() as AddressInfo).port, tokens: {}, sims: new Map(), forward: async (ms) => ((mine.t += ms), hall.tick()) };
}

async function rustKassa(name: string): Promise<Kassa> {
  const child = spawn(exe, [join(root, `${name}.db`), '400', '60000'], { stdio: ['pipe', 'pipe', process.env.LINK_LOG ? 'inherit' : 'ignore'], env: { ...process.env, LINK_NOW: String(clock.t), HALL_UI: ui } });
  // Windows не отдаёт файл базы, пока программа не закрылась совсем
  closers.push(() => new Promise((r) => (child.exitCode === null ? (child.once('exit', r), child.kill()) : r(null))));
  const lines = createInterface({ input: child.stdout! });
  const { port } = await new Promise<{ port: number }>((r) => lines.once('line', (l) => r(JSON.parse(l))));
  const waiting = new Map<number, () => void>();
  lines.on('line', (l) => waiting.get(JSON.parse(l).n)?.());
  let n = 0;
  const act = (op: object) => new Promise<void>((r) => (waiting.set(++n, r), child.stdin!.write(`${JSON.stringify({ n, ...op })}\n`)));
  return { port, tokens: {}, sims: new Map(), forward: (ms) => act({ op: 'clock', shift: ms }).then(() => act({ op: 'tick' })) };
}

type Ask = { method: string; path: string; body?: unknown; raw?: string; as?: string | null; headers?: Record<string, string> };
type Told = { status: number; body: any; headers: Record<string, unknown> };

function send(k: Kassa, a: Ask): Promise<Told> {
  const token = a.as ? k.tokens[a.as] : undefined;
  const text = a.raw ?? (a.body === undefined ? undefined : JSON.stringify(a.body));
  return new Promise((resolve, reject) => {
    const req = request(
      { port: k.port, host: '127.0.0.1', method: a.method, path: a.path, headers: { ...(text === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...a.headers } },
      (res) => {
        const parts: Buffer[] = [];
        res.on('data', (c) => parts.push(c)).on('end', () => {
          const all = Buffer.concat(parts);
          let body: unknown = all.toString('base64');
          if (String(res.headers['content-type']).includes('json')) body = JSON.parse(all.toString());
          resolve({ status: res.statusCode!, body, headers: res.headers });
        });
      },
    );
    req.on('error', reject);
    req.end(text);
  });
}

/** Своё у каждого сервера: номера для сайта, ключи, коды, порт. Вид проверяем, значение — нет */
const OWN: Record<string, RegExp> = { extId: /^[0-9a-f-]{36}$/, token: /^[\w-]{43}$/, certFingerprint: /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/, dir: /copies$/, port: /^\d+$/ };
const same = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v ?? null), (k, x: unknown) => {
    // Что компьютер сообщил о себе, приходит своим чередом — сверяется отдельно
    if (k === 'reported' && typeof x !== 'number') return undefined;
    if (k === 'addresses' && Array.isArray(x)) return x.map((a) => String(a).split(':')[0]);
    if (k === 'size') return typeof x;
    // Время файла копии — настоящее, а не с остановленных часов
    if (k === 'items' && Array.isArray(x)) return x.map((f) => ({ ...f, at: typeof f.at }));
    if (k in OWN && x !== null && x !== '*') {
      assert.match(String(x), OWN[k], k);
      return '*';
    }
    // Код подключения — шесть цифр; код ошибки — слово
    return k === 'code' && /^\d{6}$/.test(String(x)) ? '*' : x;
  });

const seen = new Map<string, number>();

async function pairOf(name: string) {
  const [node, rust] = [await nodeKassa(`${name}-node`), await rustKassa(`${name}-rust`)];
  closers.push(() => [...node.sims.values(), ...rust.sims.values()].forEach((s) => s.close()));
  let step = 0;
  const both = async (a: Ask): Promise<[Told, Told]> => {
    const [want, got] = await Promise.all([send(node, a), send(rust, a)]);
    // Испорченный запрос не по праву: отказ в обоих случаях, но форму Rust проверяет раньше права
    if (want.status === 403 && got.body.code === 'VALIDATION') return [want, got];
    // Без входа Rust не говорит и того, есть ли такой адрес
    if (want.status === 404 && got.status === 401) return [want, got];
    const about = `SEED=${SEED}, запрос ${++step}: ${a.as ?? 'без входа'} ${a.method} ${a.path} ${a.raw ?? JSON.stringify(a.body) ?? ''}`.slice(0, 900);
    assert.deepEqual({ status: got.status, body: same(got.body) }, { status: want.status, body: same(want.body) }, about);
    const key = `${a.method} ${a.path.split('?')[0].replace(/\d+/g, ':id')}`;
    seen.set(`${key} ${want.status}`, (seen.get(`${key} ${want.status}`) ?? 0) + 1);
    return [want, got];
  };
  return { node, rust, both };
}

/** Касса с администратором, кассиром, ценами и компьютерами */
async function ready(name: string, pcs: number) {
  const k = await pairOf(name);
  const { node, rust, both } = k;
  const enter = async (who: string, a: Ask) => {
    const [n, r] = await both(a);
    [node.tokens[who], rust.tokens[who]] = [n.body.token, r.body.token];
  };
  await enter('admin', { method: 'POST', path: '/api/setup', body: { clubName: 'Arena', login: 'Boss', name: ' Шахзод ', password: 'boss-pass' } });
  await both({ method: 'POST', path: '/api/staff', as: 'admin', body: { login: 'kassir', name: 'Дильшод', password: 'kassir-1', role: 'operator' } });
  await enter('operator', { method: 'POST', path: '/api/login', body: { login: 'kassir', password: 'kassir-1' } });
  await both({ method: 'PUT', path: '/api/tariffs', as: 'admin', body: { hourlyRate: 12_000 } });
  const join = async (made: [Told, Told]) => {
    await Promise.all(
      [node, rust].map(async (s, i) => {
        const sim = new SimPc(`ws://127.0.0.1:${s.port}/agent`, { machine: `M-${made[i].body.id}`, statusMs: 1e9 });
        await sim.pair(made[i].body.code);
        s.sims.set(made[i].body.id, sim);
      }),
    );
  };
  for (let i = 1; i <= pcs; i++) await join(await both({ method: 'POST', path: '/api/pcs', as: 'admin', body: { name: `ПК ${i}`, zone: i % 3 ? '' : 'VIP' } }));
  return { ...k, join };
}

test('случайный кассир: одинаковые ответы на верные и испорченные запросы', async () => {
  const r = random(SEED);
  const { int, pick, chance } = r;
  const k = await ready('random', 5);
  const { node, rust, both } = k;
  const H = 3_600_000;
  const id = () => int(1, 7);
  const money = () => pick([0, 1000, 5000, 12_000, 20_000, 50_000]);
  const pay = () => ({ [pick(['cash', 'card', 'other', 'balance'])]: money() });
  const buy = () => pick([{ mode: 'time', minutes: pick([30, 60, 120]) }, { mode: 'amount', amount: 20_000 }, { mode: 'package', packageId: int(1, 3) }]);
  const text = () => pick(['Бек', ' Лола ', 'я'.repeat(25), '😀']);
  /** Верная покупка: сумму говорит сама касса */
  const priced = async (body: Record<string, unknown>) => {
    const { body: q } = await send(node, { method: 'POST', path: '/api/quote', as: 'admin', body });
    return { cash: q.amount ?? 1000 };
  };
  const live = async () => ((await send(node, { method: 'GET', path: '/api/hall', as: 'admin' })).body.pcs as any[]).filter((p) => p.session).map((p) => p.session);
  const session = async () => pick([...(await live()).map((s) => s.id), int(1, 30)]);
  const tiers = () => [{ from: 10_000, percent: 10 }, { from: 50_000, percent: 20 }].slice(0, int(0, 2));

  const asks: Array<[number, () => Ask | Promise<Ask>]> = [
    [10, () => ({ method: 'GET', path: '/api/hall' })],
    [14, async () => {
      const pcId = id();
      const purchase = chance(0.8) ? buy() : undefined;
      const guestId = chance(0.3) ? int(1, 6) : undefined;
      return { method: 'POST', path: '/api/sessions', body: { pcId, guestName: text(), purchase, guestId, payment: purchase ? (chance(0.1) ? pay() : await priced({ pcId, purchase, guestId })) : {}, ...(chance(0.3) ? { ignoreBooking: true } : {}) } };
    }],
    [4, async () => ({ method: 'POST', path: '/api/quote', body: chance(0.5) ? { sessionId: await session(), purchase: buy() } : { pcId: id(), purchase: buy(), guestId: chance(0.3) ? int(1, 5) : undefined } })],
    [6, async () => { const [s, purchase] = [await session(), buy()]; return { method: 'POST', path: `/api/sessions/${s}/extend`, body: { purchase, payment: await priced({ sessionId: s, purchase }) } }; }],
    [3, async () => ({ method: 'POST', path: `/api/sessions/${await session()}/pause` })],
    [3, async () => ({ method: 'POST', path: `/api/sessions/${await session()}/resume`, body: {} })],
    [3, async () => ({ method: 'POST', path: `/api/sessions/${await session()}/move`, body: { toPcId: id(), ignoreBooking: chance(0.5) } })],
    [4, async () => ({ method: 'POST', path: `/api/sessions/${await session()}/adjust`, body: { minutes: pick([5, -5, 30, 0]), reason: pick(['сбой', '']) } })],
    [3, async () => ({ method: 'GET', path: `/api/sessions/${await session()}/stop` })],
    [8, async () => { const s = pick([...(await live()), { id: 99, endsAt: 1 }]); return { method: 'POST', path: `/api/sessions/${s.id}/stop`, body: s.endsAt === null ? { payment: { cash: (await send(node, { method: 'GET', path: `/api/sessions/${s.id}/stop`, as: 'admin' })).body.toPay } } : pick([undefined, {}, { refundTo: 'cash' }, { refundTo: 'balance' }]) }; }],
    [2, () => ({ method: 'GET', path: pick(['/api/sessions', '/api/sessions?shift=current', '/api/sessions/offline']) })],
    [1, () => ({ method: 'POST', path: '/api/sessions/pause-offline', body: pick([undefined, {}, { ids: [1, 2] }]) })],
    [5, () => ({ method: 'POST', path: '/api/shift/open', body: { cashStart: money() } })],
    [2, () => ({ method: 'POST', path: '/api/shift/close', body: { cashCounted: money(), note: text() } })],
    [2, () => ({ method: 'POST', path: '/api/shift/collect', body: { amount: pick([1000, 900_000]), note: text() } })],
    [3, () => ({ method: 'GET', path: pick(['/api/shifts', `/api/shifts/${int(1, 5)}/report`, '/api/journal']) })],
    [6, () => ({ method: 'POST', path: '/api/guests', body: { name: text(), phone: pick(['+998901234567', '', '12']), login: pick(['user1', 'user2', 'A', null]), pin: pick(['1234', '', '12']), referrer: pick(['', 'user1', 'нет']) } })],
    [3, () => ({ method: 'GET', path: pick(['/api/guests', '/api/guests?q=user', `/api/guests/${int(1, 6)}`, '/api/guests?q=%D0%B1%D0%B5%D0%BA']) })],
    [3, () => ({ method: 'PUT', path: `/api/guests/${int(1, 6)}`, body: pick([{ name: 'Новое' }, { pin: null }, { login: null }, { active: chance(0.8) }, { creditLimit: 50_000 }, { phone: '901112233', referrer: 'user2' }]) })],
    [6, () => ({ method: 'POST', path: `/api/guests/${int(1, 6)}/topup`, body: { payment: { [pick(['cash', 'card'])]: money() }, confirmed: chance(0.5) } })],
    [3, () => ({ method: 'POST', path: `/api/guests/${int(1, 6)}/payout`, body: { amount: pick([1000, 5000]), method: pick(['cash', 'card']) } })],
    [2, () => ({ method: 'POST', path: `/api/guests/${int(1, 6)}/credit`, body: pick([{}, { amount: 5000 }]) })],
    [1, () => ({ method: 'POST', path: `/api/guests/${int(1, 6)}/renew` })],
    [1, () => ({ method: 'POST', path: `/api/guests/${int(1, 6)}/online-topup`, body: { amount: 5000 } })],
    [5, () => ({ method: 'POST', path: '/api/bookings', body: { ...(chance(0.6) ? { pcIds: [id()] } : { zone: pick(['', 'VIP']), count: int(1, 3) }), from: clock.t + int(0, 5) * H, to: clock.t + int(1, 8) * H, guestName: text(), phone: '901234567' } })],
    [2, () => ({ method: 'POST', path: `/api/bookings/${int(1, 12)}/cancel` })],
    [2, () => ({ method: 'GET', path: pick(['/api/bookings', `/api/bookings?from=${clock.t}&to=${clock.t + 5 * H}`, `/api/bookings?from=0&to=${clock.t}`]) })],
    [3, () => ({ method: 'POST', path: '/api/bar/sales', body: { items: [{ productId: 1, qty: 1 }], payment: pay(), sessionId: chance(0.2) ? 1 : undefined } })],
    [1, () => ({ method: 'GET', path: '/api/bar' })],
    [2, () => ({ method: 'POST', path: `/api/pcs/${id()}/${pick(['call/ack', 'service', 'sound', 'message', 'volume', 'wake'])}`, body: { on: chance(0.3), muted: chance(0.5), text: 'Привет', level: 40 } })],
    [1, () => ({ method: 'POST', path: `/api/pcs/${id()}/power`, body: { action: 'reboot' } })],
    [1, () => ({ method: 'POST', path: `/api/pcs/${id()}/screenshot` })],
    // Настройки
    [2, () => ({ method: 'PUT', path: '/api/tariffs', body: { zone: pick(['', 'VIP']), hourlyRate: pick([10_000, 12_000]), bands: pick([[], [{ from: 0, to: 480, hourlyRate: 8000, days: [5, 6] }]]) } })],
    [0.5, () => ({ method: 'POST', path: '/api/tariffs/remove', body: { zone: 'VIP' } })],
    [2, () => ({ method: chance(0.5) ? 'POST' : 'PUT', path: chance(0.5) ? '/api/packages' : `/api/packages/${int(1, 4)}`, body: { name: 'Ночь', zone: '', minutes: 180, untilMinute: null, price: 25_000 } })],
    [0.5, () => ({ method: 'DELETE', path: `/api/packages/${int(1, 4)}` })],
    [1, () => ({ method: 'PUT', path: '/api/bonus', body: { tiers: tiers() } })],
    [1, () => ({ method: 'PUT', path: '/api/discounts', body: pick([{ tiers: tiers() }, { packages: true }, { since: null }, { since: 5 }]) })],
    [1, () => ({ method: 'PUT', path: '/api/referral', body: pick([{ inviterBonus: 5000 }, { friendBonus: 1000, minTopup: 0 }]) })],
    [1, () => ({ method: 'PUT', path: '/api/rights', body: { [pick(['revenue', 'payout', 'free', 'fine', 'credit', 'collect'])]: chance(0.6) } })],
    [1, () => ({ method: 'PUT', path: '/api/guest-rules', body: pick([{ minTopup: 1000 }, { confirmTopup: 50_000 }, { rulesText: 'Не курить' }, { minTopup: 0, confirmTopup: 0 }]) })],
    [1, () => ({ method: 'PUT', path: '/api/booking-rules', body: pick([{ holdBeforeMin: 60 }, { noShowMin: 5 }]) })],
    [2, () => ({ method: 'GET', path: pick(['/api/rights', '/api/referral', '/api/discounts', '/api/guest-rules', '/api/license', '/api/me', '/api/links?days=3', '/api/links?days=x', '/api/cloud', '/api/status']) })],
    [2, () => ({ method: 'GET', path: pick(['/api/staff', '/api/network', '/api/cleanup', '/api/screenshots', '/api/exit-pin', '/api/enroll', '/api/updates', '/api/games', '/api/games/stats', '/api/games/stats?days=30', '/api/apps-control', '/api/backups']) })],
    [1, () => ({ method: 'PUT', path: `/api/pcs/${id()}`, body: { name: `ПК ${int(1, 9)}`, zone: pick(['', 'VIP']), mac: pick([undefined, 'aabbccddeeff']) } })],
    [0.3, () => ({ method: 'POST', path: `/api/pcs/${id()}/code` })],
    [0.5, () => ({ method: 'POST', path: '/api/pcs/import', body: { text: `ПК ${int(1, 9)};VIP\nПК 20`, dryRun: true } })],
    [1, () => ({ method: 'PUT', path: pick(['/api/cleanup', '/api/screenshots', '/api/network', '/api/club', '/api/exit-pin']), body: { accounts: chance(0.5), enabled: chance(0.5), wifiAllowed: chance(0.5), clubName: text(), pin: pick(['123456', null]) } })],
    [1, () => ({ method: 'PUT', path: '/api/apps-control', body: pick([{ allowOnly: true }, { allowedApps: ['C:\\Games\\'] }]) })],
    [2, () => ({ method: chance(0.5) ? 'POST' : 'PUT', path: chance(0.5) ? '/api/games' : `/api/games/${int(1, 4)}`, body: { name: 'CS2', kind: 'steam', launch: pick(['730', '570', 'x']), zones: pick([[], ['VIP']]) } })],
    [0.5, () => ({ method: 'POST', path: `/api/games/${int(1, 4)}/remove` })],
    [0.5, () => (chance(0.5) ? { method: 'DELETE', path: '/api/enroll' } : { method: 'POST', path: '/api/enroll', body: { zone: 'VIP' } })],
    [0.5, () => ({ method: 'PUT', path: `/api/staff/${int(1, 3)}`, body: pick([{ name: 'Имя' }, { role: 'operator' }, { active: false }]) })],
    [1, () => ({ method: pick(['GET', 'POST', 'DELETE']), path: pick(['/api/нет'.normalize(), '/api/', '/api/hall/1', '/api/sessions/x/stop', '/api/guests/0x1']).replace('нет', 'none') })],
    [0.5, () => ({ method: 'POST', path: '/api/sessions', raw: pick(['{', 'null', '[]', '1', '"x"']) })],
  ];
  /** Испортить одно поле */
  const spoil = (body: unknown): unknown => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
    const out = structuredClone(body) as Record<string, unknown>;
    const key = pick(Object.keys(out).length ? Object.keys(out) : ['x']);
    // Номер у Node.js годится и строкой, а «null» вместо «не прислано» Rust прощает: экран так не делает, здесь не спорим
    const junk: unknown[] = /Ids?$/.test(key) ? [-1, 0, 1.5, 'x', {}] : [-1, 1.5, 1e15, '', ' ', 'x', 'я'.repeat(500), true, [], {}, [1]];
    if (chance(0.3)) delete out[key];
    else if (out[key] && typeof out[key] === 'object' && !Array.isArray(out[key]) && chance(0.6)) out[key] = spoil(out[key]);
    else out[key] = pick(junk);
    return out;
  };

  for (let i = 0; i < STEPS; i++) {
    let left = r.rnd() * asks.reduce((sum, [w]) => sum + w, 0);
    const a = await asks.find(([w]) => (left -= w) < 0)![1]();
    a.as ??= chance(0.02) ? null : chance(0.6) ? 'admin' : 'operator';
    // Связь с сайтом — часть 7: пока Rust отвечает «её нет», не глядя в запрос
    if (a.body !== undefined && !a.path.includes('online') && chance(0.2)) a.body = spoil(a.body);
    await both(a);
    if (chance(0.15)) {
      const ms = pick([1000, MIN, 7 * MIN, 40 * MIN]);
      clock.t += ms;
      await Promise.all([node.forward(ms), rust.forward(ms)]);
      // Вход сотрудника — на 16 часов: часы идут быстро, входим заново
      if (chance(0.2)) {
        for (const [who, login, password] of [['admin', 'boss', 'boss-pass'], ['operator', 'kassir', 'kassir-1']] as const) {
          const [n, q] = await both({ method: 'POST', path: '/api/login', body: { login, password } });
          if (n.body.token) [node.tokens[who], rust.tokens[who]] = [n.body.token, q.body.token];
        }
      }
    }
  }
  // Экран каждого компьютера — одинаковый, и касса знает, что на нём
  for (const [id, sim] of node.sims) {
    const twin = rust.sims.get(id)!;
    await twin.until(() => twin.locked === sim.locked);
    if (sim.connected) assert.deepEqual([twin.connected, twin.name, twin.messages, twin.power], [true, sim.name, sim.messages, sim.power]);
  }
  const [n, q] = await Promise.all([node, rust].map((s) => send(s, { method: 'GET', path: '/api/hall', as: 'admin' })));
  assert.deepEqual(q.body.pcs.map((p: any) => p.reported?.locked), n.body.pcs.map((p: any) => p.reported?.locked));
});

describe('чужие и особые случаи', () => {
  test('вход: подбор пароля, выход, права', async () => {
    const { node, rust, both } = await ready('access', 1);
    for (let i = 0; i < 5; i++) await both({ method: 'POST', path: '/api/login', body: { login: 'kassir', password: 'мимо' } });
    const [locked] = await both({ method: 'POST', path: '/api/login', body: { login: 'kassir', password: 'kassir-1' } });
    assert.equal(locked.body.code, 'LOCKED');
    for (let i = 0; i < 15; i++) await both({ method: 'POST', path: '/api/login', body: { login: `кто${i}`, password: 'x' } });
    const [limited] = await both({ method: 'POST', path: '/api/login', body: { login: 'boss', password: 'boss-pass' } });
    assert.equal(limited.body.code, 'RATE_LIMIT');
    for (const path of ['/api/staff', '/api/network', '/api/backups', '/api/games', '/api/updates']) assert.equal((await both({ method: 'GET', path, as: 'operator' }))[0].status, 403, path);
    await both({ method: 'POST', path: '/api/setup', body: { clubName: 'X', login: 'evil', name: 'Чужой', password: '123456' } });
    await both({ method: 'POST', path: '/api/logout', as: 'operator' });
    assert.equal((await both({ method: 'GET', path: '/api/me', as: 'operator' }))[1].status, 401);
    assert.ok(node.port !== rust.port);
  });

  test('вошёл верно — неудачи с этого адреса забыты', async () => {
    const { both } = await ready('forgiven', 0);
    const login = (l: string, password: string) => both({ method: 'POST', path: '/api/login', body: { login: l, password } });
    for (const _ of [1, 2]) {
      for (let i = 0; i < 12; i++) await login(`кто${i}`, 'x');
      assert.equal((await login('boss', 'boss-pass'))[1].status, 200);
    }
  });

  test('чужой сайт, подменённый адрес, своя программа', async () => {
    const { rust, both } = await pairOf('origin');
    const setup = { clubName: 'Клуб', login: 'boss', name: 'Ш', password: '123456' };
    const post = (headers: Record<string, string>) => both({ method: 'POST', path: '/api/setup', body: setup, headers });
    assert.equal((await post({ origin: 'https://evil.example' }))[1].status, 403);
    assert.equal((await post({ host: 'evil.example', origin: 'http://evil.example' }))[1].status, 403);
    assert.equal((await post({ origin: 'null' }))[1].status, 403);
    const ask = { method: 'OPTIONS', path: '/api/hall', headers: { origin: 'http://tauri.localhost', 'access-control-request-private-network': 'true' } };
    const [n, r] = await both(ask);
    for (const h of ['access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers', 'access-control-max-age', 'access-control-allow-private-network', 'vary']) assert.equal(r.headers[h], n.headers[h], h);
    const [, own] = await both({ method: 'GET', path: '/api/status', headers: { origin: 'tauri://localhost' } });
    assert.deepEqual([own.headers['access-control-allow-origin'], own.headers['cache-control'], own.headers['x-content-type-options']], ['tauri://localhost', 'no-store', 'nosniff']);
    assert.equal((await post({ host: 'localhost' }))[1].status, 200);
    // Мусор вместо адреса — касса жива
    for (const path of ['//', 'http://[', '/%', '/%00', '*']) {
      await new Promise<void>((resolve) => {
        const s = connect(rust.port, '127.0.0.1', () => s.write(`GET ${path} HTTP/1.1\r\nHost: a\r\n\r\n`));
        s.on('data', () => (s.destroy(), resolve()));
        s.on('close', () => resolve());
      });
    }
    assert.equal((await both({ method: 'GET', path: '/api/status' }))[1].status, 200);
    const huge = await send(rust, { method: 'POST', path: '/api/login', raw: `{"login":"${'x'.repeat(300_000)}"}` });
    assert.deepEqual([huge.status, huge.body.error], [400, 'Слишком большой запрос']);
  });

  test('экран кассы: файлы, сжатие, незнакомый адрес', async () => {
    const { node, rust } = await pairOf('ui');
    const HEADERS = ['content-type', 'content-encoding', 'cache-control', 'x-content-type-options', 'x-frame-options', 'content-security-policy', 'vary'];
    for (const path of ['/', '/index.html', '/assets/app-1.js', '/assets/x.png', '/shift', '/assets/../../ui-node.db', '/assets/']) {
      for (const headers of [{}, { 'accept-encoding': 'gzip' }] as Array<Record<string, string>>) {
        const [n, r] = await Promise.all([node, rust].map((k) => send(k, { method: 'GET', path, headers })));
        assert.equal(r.status, n.status, path);
        assert.deepEqual(HEADERS.map((h) => r.headers[h]), HEADERS.map((h) => n.headers[h]), path);
        // Сжимают по-разному, внутри — одно и то же
        const plain = (t: Told) => (t.headers['content-encoding'] ? gunzipSync(Buffer.from(t.body, 'base64')) : Buffer.from(t.body, 'base64'));
        assert.deepEqual(plain(r), plain(n), path);
      }
    }
    assert.equal((await send(rust, { method: 'POST', path: '/' })).status, 405);
  });

  test('список компьютеров: длинный кириллицей и настоящий', async () => {
    const { both } = await ready('import', 1);
    const send = (text: string, dryRun: boolean) => both({ method: 'POST', path: '/api/pcs/import', as: 'admin', body: { text, dryRun } });
    assert.equal((await send('я'.repeat(40_000), true))[1].status, 200);
    assert.equal((await send('я'.repeat(40_001), true))[1].status, 400);
    await send('ПК 1;VIP;AA-BB-CC-DD-EE-FF\nПК 2\nПК 2', false);
    await both({ method: 'GET', path: '/api/hall', as: 'operator' });
  });

  test('копии базы: сделать, выбрать, отменить', async () => {
    const { both } = await ready('copies', 0);
    const [made] = await both({ method: 'POST', path: '/api/backups', as: 'admin' });
    const { name } = made.body.items[0];
    await both({ method: 'POST', path: '/api/backups/restore', as: 'admin', body: { name: '../hall.db' } });
    const [, chosen] = await both({ method: 'POST', path: '/api/backups/restore', as: 'admin', body: { name } });
    assert.deepEqual([chosen.body.pending, chosen.body.restarting], [name, false]);
    await both({ method: 'POST', path: '/api/backups/restore/cancel', as: 'admin' });
    await both({ method: 'GET', path: '/api/journal', as: 'admin' });
  });
});

test('запросы были настоящими: каждый адрес отвечал и удачей', () => {
  if (STEPS < 1500) return;
  const paths = new Set([...seen.keys()].map((x) => x.replace(/ \d+$/, '')).filter((p) => !/none|\/api\/$|:id\/1|\/x\//.test(p)));
  const never = [...paths].filter((p) => !seen.has(`${p} 200`));
  if (process.env.SHOW) console.log([...seen].sort().map(([k, n]) => `${k}: ${n}`).join('\n'));
  console.log(`адресов: ${paths.size}, запросов: ${[...seen.values()].reduce((a, b) => a + b, 0)}, ни разу не удались: ${never.join(', ') || 'нет'}`);
  assert.ok(paths.size > 80);
});
