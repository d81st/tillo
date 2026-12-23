import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SimPc } from '../../src/sim.js';
import { contractProblems, fakeSite } from '../../src/site.fake.js';
import { random } from './rnd.js';

/**
 * Долгий прогон готовой кассы на Rust: 40 компьютеров, кассиры, гости, подставной сайт, обрывы и сбои — часами.
 *
 *   LONG_MIN=330 node --import tsx core/cases/long.ts      (на GitHub — .github/workflows/hall-long.yml)
 *
 * Деньги ведёт и сам прогон, по ответам на свои действия, и каждую минуту сверяет с кассой. Первую часть времени касса то и дело
 * «умирает» посреди работы: подтверждённое пропасть не должно. Потом живёт без перезапусков до конца — видно, растёт ли память.
 */

const MINUTES = Number(process.env.LONG_MIN ?? 5);
const SEED = Number(process.env.SEED ?? Date.now() % 100_000);
const EXE = process.env.LONG_EXE ?? fileURLToPath(new URL(`../target/release/tillo-hall${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
const WIN = process.platform === 'win32';
/** Короткий прогон — те же события, но чаще */
const PACE = Math.min(1, Math.max(0.1, MINUTES / 60));
const MIN = 60_000;
const start = Date.now();
const end = start + MINUTES * MIN;
/** До этого времени касса падает, после — живёт одной жизнью */
const calmFrom = start + Math.min(45, MINUTES * 0.25) * MIN;

const { int, pick, chance } = random(SEED);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'tillo-long-'));
const db = join(dir, 'hall.db');

/* ---------- Что пошло не так ---------- */

const problems: string[] = [];
const seen = new Map<string, number>();
function problem(text: string) {
  const kind = text.replace(/\d+/g, '#').slice(0, 120);
  const n = (seen.get(kind) ?? 0) + 1;
  seen.set(kind, n);
  if (n > 5) return;
  problems.push(`${stamp()} ${text}`);
  console.log(`  ОШИБКА ${text}`);
}
const stamp = () => `${((Date.now() - start) / MIN).toFixed(1)}м`;
const counts = new Map<string, number>();
const count = (what: string) => counts.set(what, (counts.get(what) ?? 0) + 1);

/* ---------- Касса ---------- */

let child: ChildProcess;
let port = 0;
let token = '';
/** Касса сейчас и не должна отвечать */
let down = true;
let lives = 0;

async function freePort(): Promise<number> {
  return new Promise((r) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port;
      s.close(() => r(p));
    });
  });
}

/**
 * Проверка ПИН берёт 16 МБ. Linux после первого раза оставляет такой буфер потоку про запас, и память растёт ступеньками по 16 МБ,
 * хотя касса её вернула: 30 → 128 МБ за сотню входов вместо 14 → 16. Своя утечка за ними не видна. Windows отдаёт сразу.
 */
const GIVE_BACK = WIN ? {} : { MALLOC_MMAP_THRESHOLD_: String(2 ** 20) };

async function boot() {
  const began = Date.now();
  child = spawn(EXE, [], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...GIVE_BACK, HALL_DB: db, HALL_PORT: String(port), HALL_DISCOVERY_PORT: '0', HALL_CLOUD_URL: site.url } });
  const me = child;
  const hear = (chunk: Buffer) => {
    for (const line of chunk.toString().split('\n').filter(Boolean)) {
      appendFileSync(join(dir, 'kassa.log'), `${line}\n`);
      if (/ERROR|паника/.test(line)) problem(`касса пишет: ${line}`);
    }
  };
  me.stdout!.on('data', hear);
  me.stderr!.on('data', hear);
  me.once('exit', (code, signal) => {
    if (!down && me === child) problem(`касса закрылась сама: код ${code}, сигнал ${signal}`);
  });
  while (!(await fetch(`http://127.0.0.1:${port}/api/status`).then((r) => r.ok, () => false))) {
    if (Date.now() - began > 30_000) throw new Error('касса не открылась за 30 секунд');
    await sleep(20);
  }
  lives++;
  down = false;
  return Date.now() - began;
}

/** Отказы, которые в живом зале случаются и ошибкой не являются */
const USUAL = new Set(['PC_BUSY', 'PC_OFFLINE', 'PC_NO_ANSWER', 'NOT_ACTIVE', 'NO_BALANCE', 'GUEST_BUSY', 'PAYMENT_MISMATCH', 'NO_SESSION', 'OUT_OF_STOCK', 'NOT_ENOUGH_CASH', 'UNLIMITED', 'PC_SERVICE', 'OFFLINE', 'CLOUD', 'CLOUD_DOWN', 'TOO_LITTLE', 'NOT_FOUND']);
const slowest = { ms: 0, path: '', at: 0 };

async function ask(method: string, path: string, body?: unknown): Promise<any | null> {
  const from = performance.now();
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    const out = (await r.json()) as any;
    const ms = performance.now() - from;
    if (ms > slowest.ms) Object.assign(slowest, { ms, path: `${method} ${path}`, at: (Date.now() - start) / MIN });
    if (method === 'GET' && path === '/hall') times.push(ms);
    if (r.ok) return out;
    count(`отказ ${out.code}`);
    if (!USUAL.has(out.code)) problem(`${method} ${path} ${JSON.stringify(body)?.slice(0, 200) ?? ''}: ${r.status} ${JSON.stringify(out)}`);
    return null;
  } catch (e) {
    if (!down) problem(`${method} ${path}: нет ответа — ${(e as Error).message}`);
    return null;
  }
}
const times: number[] = [];

/** Действия идут внахлёст; сверка, смена и сбой — когда начатое закончено */
let busy = 0;
let closed = false;
async function act<T>(f: () => Promise<T>): Promise<T> {
  while (closed) await sleep(5);
  busy++;
  try {
    return await f();
  } finally {
    busy--;
  }
}
async function alone<T>(f: () => Promise<T>): Promise<T> {
  while (closed) await sleep(5);
  closed = true;
  try {
    while (busy > 0) await sleep(5);
    return await f();
  } finally {
    closed = false;
  }
}

/* ---------- Деньги, как их считает прогон ---------- */

type Way = 'cash' | 'card' | 'balance';
const money = { drawer: 0, card: 0, sessions: { cash: 0, card: 0, balance: 0 }, bar: 0, toGuests: 0, shifts: 0 };
/** Сессия, которую завёл прогон: чем платят и сколько уже внесено */
const paid = new Map<number, { way: Way; sum: number }>();
const RATE = 12_000;

function take(way: Way, sum: number) {
  if (way === 'cash') money.drawer += sum;
  if (way === 'card') money.card += sum;
  money.sessions[way] += sum;
}

/* ---------- Зал ---------- */

interface Pc { id: number; key: string; sim: SimPc; wanted: boolean }
const pcs: Pc[] = [];
interface Guest { id: number; login: string; pin: string }
const guests: Guest[] = [];
let map: any = null;

/** Программа ПК: пока «включена», держит связь и после обрыва подключается сама */
async function keepPc(pc: Pc) {
  while (!over) {
    if (pc.wanted && !pc.sim.connected && !down) await pc.sim.connect(pc.key).catch(() => {});
    pc.sim.history.length = 0;
    pc.sim.messages.length = 0;
    await sleep(int(300, 1500));
  }
}

async function cashier() {
  while (!over) {
    await act(oneDeed);
    await sleep(int(100, 900));
  }
}

async function oneDeed() {
  if (down || !map) return;
  const pc = pick(map.pcs as any[]);
  const s = pc.session;
  if (!s) {
    if (pc.status !== 'free' || !chance(0.8)) return void (await sideDeed(pc));
    const way: Way = pick(['cash', 'cash', 'card', 'balance']);
    if (chance(0.12) && way !== 'balance') {
      const v = await ask('POST', '/sessions', { pcId: pc.id, guestName: 'Без лимита' });
      if (v) (paid.set(v.id, { way, sum: 0 }), count('сессия без лимита'));
      return;
    }
    const minutes = int(1, 6);
    const sum = (RATE / 60) * minutes;
    const guest = way === 'balance' ? pick(guests) : null;
    const v = await ask('POST', '/sessions', { pcId: pc.id, guestName: guest ? '' : 'Гость', guestId: guest?.id, purchase: { mode: 'time', minutes }, payment: { [way]: sum } });
    if (!v) return;
    paid.set(v.id, { way, sum });
    take(way, sum);
    count('сессия');
    if (v.paid !== sum) problem(`сессия ${v.id}: оплачено ${v.paid}, а внесли ${sum}`);
    return;
  }
  const mine = paid.get(s.id);
  const deed = int(1, 10);
  if (deed <= 2) return void (await ask('POST', `/sessions/${s.id}/${s.status === 'paused' ? 'resume' : 'pause'}`) && count('пауза и снова'));
  if (deed === 3) {
    const free = (map.pcs as any[]).filter((p) => p.status === 'free');
    if (free.length && (await ask('POST', `/sessions/${s.id}/move`, { toPcId: pick(free).id }))) count('пересадка');
    return;
  }
  if (deed <= 5 && mine && s.mode !== 'unlimited' && mine.way !== 'balance') {
    const minutes = int(1, 4);
    const sum = (RATE / 60) * minutes;
    if (await ask('POST', `/sessions/${s.id}/extend`, { purchase: { mode: 'time', minutes }, payment: { [mine.way]: sum } })) {
      mine.sum += sum;
      take(mine.way, sum);
      count('продление');
    }
    return;
  }
  if (deed === 6 && mine) {
    const limited = s.mode !== 'unlimited';
    const due = limited ? 0 : ((await ask('GET', `/sessions/${s.id}/stop`))?.toPay ?? -1);
    if (due < 0) return;
    const v = await ask('POST', `/sessions/${s.id}/stop`, limited ? { refundTo: mine.way } : { payment: { [mine.way]: due } });
    if (!v) return;
    if (limited) {
      take(mine.way, -v.refund);
      if (v.refund + v.charge !== mine.sum) problem(`сессия ${s.id}: вернули ${v.refund} + сыграно ${v.charge} ≠ внесли ${mine.sum}`);
    } else {
      take(mine.way, due);
    }
    count(limited ? 'возврат' : 'расчёт без лимита');
    return;
  }
  await sideDeed(pc);
}

async function sideDeed(pc: any) {
  const what = int(1, 9);
  if (what <= 3) {
    const way = pick(['cash', 'card'] as const);
    const items = [{ productId: int(1, 3), qty: int(1, 2) }];
    const total = items.reduce((n, i) => n + PRODUCTS[i.productId - 1].price * i.qty, 0);
    const v = await ask('POST', '/bar/sales', { items, payment: { [way]: total }, ...(pc.session ? { sessionId: pc.session.id } : {}) });
    if (v) ((way === 'cash' ? (money.drawer += total) : (money.card += total)), (money.bar += total), count('бар'));
  } else if (what <= 6) {
    const g = pick(guests);
    const sum = int(2, 20) * 1000;
    if (await ask('POST', `/guests/${g.id}/topup`, { payment: { cash: sum } })) ((money.drawer += sum), (money.toGuests += sum), count('пополнение'));
  } else if (what === 7) {
    const g = pick(guests);
    const sum = int(1, 3) * 1000;
    if (await ask('POST', `/guests/${g.id}/payout`, { amount: sum, method: 'cash' })) ((money.drawer -= sum), (money.toGuests -= sum), count('выдача остатка'));
  } else if (what === 8) {
    if (pc.online && (await ask('POST', `/pcs/${pc.id}/message`, { text: 'Осталось мало времени' }))) count('сообщение');
  } else if (pc.online) {
    await ask('POST', `/pcs/${pc.id}/volume`, { level: int(0, 100) });
  }
}

/** Гость садится сам, по логину и ПИН, и сам заканчивает: несыгранное — назад на баланс */
async function selfGuest() {
  while (!over) {
    await sleep(int(1500, 6000));
    await act(async () => {
      if (down || !map) return;
      const free = (map.pcs as any[]).filter((p) => p.status === 'free' && !p.session);
      const pc = pcs.find((p) => p.id === (free.length ? pick(free).id : 0));
      if (!pc?.sim.connected) return;
      const g = pick(guests);
      const r = await pc.sim.login(g.login, g.pin).catch(() => null);
      if (r && !r.ok && !USUAL.has(r.code ?? '')) problem(`вход гостя: ${JSON.stringify(r)}`);
      if (!r?.ok) return;
      count('гость сел сам');
      leaving.push({ pc, at: Date.now() + int(5, 90) * 1000 });
    });
    for (const l of leaving.splice(0)) {
      if (l.at > Date.now()) leaving.push(l);
      else await act(async () => ((await l.pc.sim.logout().catch(() => null))?.ok ? count('гость закончил сам') : null));
    }
  }
}
const leaving: Array<{ pc: Pc; at: number }> = [];

/** Экраны кассы: главный — каждую секунду, остальные разделы — изредка */
async function screen(k: number) {
  while (!over) {
    if (!down) {
      const h = await ask('GET', '/hall');
      if (h) map = h;
      if (chance(0.05)) await ask('GET', pick(['/guests', '/journal', '/shifts', '/links', '/sessions', '/bar', '/bookings', `/guests/${pick(guests).id}`, '/games/stats', '/backups', '/cloud']));
    }
    await sleep(900 + k * 37);
  }
}

/** Сеть: пропадают компьютеры по одному и всем залом, в порт стучится мусор */
async function network() {
  let blackout = Date.now() + 6 * MIN * PACE;
  while (!over) {
    await sleep(int(4000, 20_000));
    if (over) return;
    const all = Date.now() > blackout;
    if (all) blackout = Date.now() + int(8, 15) * MIN * PACE;
    const lost = all ? pcs : Array.from({ length: int(1, 3) }, () => pick(pcs));
    count(all ? 'пропал коммутатор' : 'обрыв');
    for (const p of lost) ((p.wanted = false), p.sim.close());
    await sleep(int(500, all ? 15_000 : 6000));
    for (const p of lost) p.wanted = true;
    for (const junk of [Buffer.from([0x16, 3, 1, 255, 255, 0]), Buffer.from('GET /%00 HTTP/9.9\r\n\r\n'), Buffer.alloc(0)]) {
      const s = connect(port, '127.0.0.1', () => s.write(junk));
      s.on('error', () => {});
      setTimeout(() => s.destroy(), 1000);
    }
  }
}

/** Сайт пропадает, теряет ответы, рвёт постоянное подключение; гости платят онлайн */
async function siteLife() {
  while (!over) {
    await sleep(int(60, 180) * 1000 * PACE);
    const trouble = pick(['down', 'loseAnswer', 'kick', 'slow'] as const);
    count(`сайт: ${trouble}`);
    if (trouble === 'kick') site.kick(1012);
    else if (trouble === 'slow') site.slowMs = 3000;
    else site[trouble] = true;
    await sleep(int(20, 90) * 1000 * PACE);
    ((site.down = false), (site.loseAnswer = false), (site.slowMs = 0));
    // Касса помнит, что сказала сайту, — а прогону память ни к чему
    ((site.calls.length = 0), (site.heard.length = 0));
    await act(async () => {
      if (down) return;
      const g = pick(guests);
      const t = await ask('POST', `/guests/${g.id}/online-topup`, { amount: 5000 });
      if (!t) return;
      site.online.get(t.id)!.status = 'paid';
      site.tell({ online: { on: true, title: 'Т', test: true }, onlineTopupsPaid: 1, pricesVersion: 0 });
      count('онлайн-оплата');
    });
  }
}

/** Смену сдают, деньги пересчитаны — расхождения нет */
async function changeShift() {
  await alone(async () => {
    const s = await ask('POST', '/shift/close', { cashCounted: money.drawer });
    if (!s) return;
    if (s.discrepancy !== 0) problem(`смена сдана с расхождением ${s.discrepancy}: по кассе ${s.cashExpected}, по прогону ${money.drawer}`);
    if (s.card.net !== money.card) problem(`смена, карта: по кассе ${s.card.net}, по прогону ${money.card}`);
    money.shifts++;
    ((money.drawer = 100_000), (money.card = 0));
    await ask('POST', '/shift/open', { cashStart: 100_000 });
    count('смена');
  });
}

/** Касса умирает посреди работы: пополнения в полёте. Подтверждённое — на месте, неподтверждённое — либо целиком, либо никак */
async function crash() {
  await alone(async () => {
    const fresh = [];
    for (let i = 0; i < 8; i++) fresh.push((await ask('POST', '/guests', { name: `Сбой ${lives}-${i}`, phone: `+99891${String(lives * 10 + i).padStart(7, '0')}` })).id as number);
    down = true;
    const sum = 7000;
    const sent = fresh.map((id) => ask('POST', `/guests/${id}/topup`, { payment: { cash: sum } }));
    await sleep(int(0, 25));
    const gone = new Promise((r) => child.once('exit', r));
    child.kill('SIGKILL');
    await gone;
    const answers = await Promise.all(sent);
    const opened = await boot();
    for (const [i, id] of fresh.entries()) {
      const { balance } = (await ask('GET', `/guests/${id}`)).guest;
      if (answers[i] && balance !== sum) problem(`сбой: пополнение подтверждено, а на балансе ${balance}`);
      if (balance !== 0 && balance !== sum) problem(`сбой: пополнение прошло наполовину — ${balance}`);
      ((money.drawer += balance), (money.toGuests += balance));
      count(answers[i] ? 'сбой: подтверждено' : balance ? 'сбой: успело без ответа' : 'сбой: не успело');
    }
    await compare(`после сбоя (открылась за ${opened} мс)`);
  });
}

/** Касса и прогон насчитали одно и то же */
async function compare(when: string) {
  const h = await ask('GET', '/hall');
  if (!h?.shift) return problem(`${when}: нет смены`);
  if (h.shift.cashExpected !== money.drawer) problem(`${when}: наличных по кассе ${h.shift.cashExpected}, по прогону ${money.drawer}`);
  if (h.shift.card.net !== money.card) problem(`${when}: по карте в кассе ${h.shift.card.net}, по прогону ${money.card}`);
  // Экраны: открыт только там, где идёт оплаченное время
  await sleep(1500);
  const now = (await ask('GET', '/hall'))?.pcs as any[];
  for (const p of now ?? []) {
    const sim = pcs.find((x) => x.id === p.id)!.sim;
    if (!p.online || !sim.connected) continue;
    const open = p.status === 'busy';
    const left = p.session?.remainingMs;
    if (left != null && left < 3000) continue;
    if (sim.locked === open) problem(`${when}: ${p.name} — в кассе ${p.status}, а экран ${sim.locked ? 'закрыт' : 'открыт'}`);
  }
}

/* ---------- Замеры ---------- */

interface Sample { at: number; mb: number; handles: number; threads: number; cpu: number; p50: number; p99: number; db: number }
const samples: Sample[] = [];
async function measure(): Promise<Sample> {
  let mb = 0, handles = 0, threads = 0, cpu = 0;
  try {
    if (WIN) {
      const p = JSON.parse((await promisify(execFile)('powershell', ['-NoProfile', '-Command', `$p = Get-Process -Id ${child.pid}; @{ m = $p.WorkingSet64; h = $p.HandleCount; t = $p.Threads.Count; c = $p.CPU } | ConvertTo-Json -Compress`])).stdout);
      [mb, handles, threads, cpu] = [p.m / 2 ** 20, p.h, p.t, p.c];
    } else {
      const s = readFileSync(`/proc/${child.pid}/status`, 'utf8');
      const stat = readFileSync(`/proc/${child.pid}/stat`, 'utf8').split(') ')[1].split(' ');
      [mb, threads] = [Number(/VmRSS:\s+(\d+)/.exec(s)![1]) / 1024, Number(/Threads:\s+(\d+)/.exec(s)![1])];
      [handles, cpu] = [readdirSync(`/proc/${child.pid}/fd`).length, (Number(stat[11]) + Number(stat[12])) / 100];
    }
  } catch (e) {
    problem(`замер не получился: ${(e as Error).message}`);
  }
  const t = times.splice(0).sort((a, b) => a - b);
  const at = (q: number) => Math.round((t[Math.floor((t.length - 1) * q)] ?? 0) * 10) / 10;
  const size = [db, `${db}-wal`].reduce((n, f) => n + (existsSync(f) ? statSync(f).size : 0), 0) / 2 ** 20;
  return { at: Date.now(), mb: Math.round(mb * 10) / 10, handles, threads, cpu: Math.round(cpu * 10) / 10, p50: at(0.5), p99: at(0.99), db: Math.round(size * 10) / 10 };
}
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;

/* ---------- Прогон ---------- */

const PRODUCTS = [
  { id: 1, name: 'Кола', price: 10_000, category: 'Напитки', trackStock: false, stock: 0 },
  { id: 2, name: 'Вода', price: 4000, category: 'Напитки', trackStock: false, stock: 0 },
  { id: 3, name: 'Чипсы', price: 14_000, category: 'Снеки', trackStock: true, stock: 1_000_000 },
];
let over = false;
const site = await fakeSite(Date.now);

async function prepare() {
  port = await freePort();
  site.products = PRODUCTS;
  site.sockets = true;
  site.codes.set('123456', 'long-key'.padEnd(43, 'x'));
  await boot();
  token = (await ask('POST', '/setup', { clubName: 'Долгий вечер', login: 'admin', name: 'Админ', password: 'admin-123' })).token;
  await ask('PUT', '/tariffs', { hourlyRate: RATE });
  for (let i = 1; i <= 40; i++) {
    const { id, code } = await ask('POST', '/pcs', { name: `ПК ${i}`, zone: '' });
    const sim = new SimPc(`ws://127.0.0.1:${port}/agent`, { machine: `LONG-${i}`, version: 'long', net: 'cable' });
    await sim.pair(code);
    pcs.push({ id, key: sim.key!, sim, wanted: true });
  }
  await ask('POST', '/cloud/pair', { code: '123456' });
  for (let i = 0; !((await ask('GET', '/bar'))?.products?.length >= 3); i++) {
    if (i > 100) throw new Error('каталог бара не пришёл с сайта');
    await sleep(200);
  }
  money.drawer = 100_000;
  await ask('POST', '/shift/open', { cashStart: 100_000 });
  for (let i = 1; i <= 30; i++) {
    const { id } = await ask('POST', '/guests', { name: `Гость ${i}`, phone: `+9989000000${String(i).padStart(2, '0')}`, login: `gost${i}`, pin: '4321' });
    guests.push({ id, login: `gost${i}`, pin: '4321' });
    if (await ask('POST', `/guests/${id}/topup`, { payment: { cash: 20_000 } })) ((money.drawer += 20_000), (money.toGuests += 20_000));
  }
}

async function finish() {
  over = true;
  await sleep(2000);
  ((site.down = false), (site.loseAnswer = false), (site.slowMs = 0));
  for (const p of pcs) if (!p.sim.connected) await p.sim.connect(p.key).catch(() => {});
  // Все доигрывают: кого завёл прогон — тем же способом, кто сел сам — на баланс
  for (let round = 0; round < 5; round++) {
    const busyPcs = ((await ask('GET', '/hall'))?.pcs as any[]).filter((p) => p.session);
    if (!busyPcs.length) break;
    for (const { session: s } of busyPcs) {
      const mine = paid.get(s.id) ?? { way: 'balance' as Way, sum: s.paid };
      const limited = s.mode !== 'unlimited';
      const due = limited ? 0 : ((await ask('GET', `/sessions/${s.id}/stop`))?.toPay ?? 0);
      const v = await ask('POST', `/sessions/${s.id}/stop`, limited ? { refundTo: mine.way } : { payment: { [mine.way]: due } });
      if (v) take(mine.way, limited ? -v.refund : due);
    }
  }
  await compare('в конце');
  await changeShift();
  const from = Date.now();
  for (;;) {
    const c = await ask('POST', '/cloud/sync');
    if (c?.pending === 0 && ![...site.online.values()].some((t) => t.status === 'paid' && !t.applied)) {
      if (c.rejected) problem(`сайт не принял записей: ${c.rejected}`);
      break;
    }
    if (Date.now() - from > 90_000) {
      problem(`обмен не закончился: ${JSON.stringify(c)}`);
      break;
    }
    await sleep(1000);
  }

  // Сайт получил всё и ровно один раз: суммы сходятся с тем, что вносили гости
  const sum = (list: Iterable<any>, f: (x: any) => number) => [...list].reduce((n, x) => n + f(x), 0);
  const same = (what: string, a: number, b: number) => (a === b ? console.log(`  сошлось: ${what} — ${a}`) : problem(`${what}: на сайте ${a}, по прогону ${b}`));
  same('сессии, наличные', sum(site.sessions.values(), (s) => s.cash), money.sessions.cash);
  same('сессии, карта', sum(site.sessions.values(), (s) => s.card), money.sessions.card);
  same('бар', sum(site.barSales.values(), (s) => s.cash + s.card), money.bar);
  same('сданные смены', site.shifts.size, money.shifts);
  const online = sum(site.online.values(), (t) => (t.applied ? t.amount : 0));
  let left = 0;
  const c = new DatabaseSync(db, { readOnly: true });
  left = Number((c.prepare('SELECT SUM(balance) AS n FROM guests').get() as any).n);
  same('балансы гостей: пополнили − сыграли', money.toGuests + online - sum(site.sessions.values(), (s) => s.balance ?? 0), left);
  c.close();

  // Закрывается по-человечески, база цела
  down = true;
  const gone = new Promise((r) => child.once('exit', r));
  child.kill(WIN ? 'SIGKILL' : 'SIGINT');
  await Promise.race([gone, sleep(20_000).then(() => problem('касса не закрылась за 20 секунд'))]);
  const d = new DatabaseSync(db);
  const whole = JSON.stringify(d.prepare('PRAGMA integrity_check').all());
  if (!whole.includes('"ok"')) problem(`база повреждена: ${whole.slice(0, 200)}`);
  if (d.prepare('PRAGMA foreign_key_check').all().length) problem('в базе ссылки в никуда');
  d.close();
}

function report() {
  const calm = samples.filter((s) => s.at > calmFrom + 5 * MIN * PACE);
  const part = Math.max(1, Math.floor(calm.length / 6));
  // Первый отрезок — разогрев: память сравниваем со вторым
  const [early, late] = [calm.slice(part, part * 2), calm.slice(-part)];
  const grew = (f: (s: Sample) => number) => [median(early.map(f)), median(late.map(f))];
  const [mb0, mb1] = grew((s) => s.mb);
  const [h0, h1] = grew((s) => s.handles);
  const [, t1] = grew((s) => s.threads);
  if (MINUTES >= 30 && mb1 - mb0 > Math.max(12, mb0 * 0.25)) problem(`память растёт: ${mb0} → ${mb1} МБ`);
  if (MINUTES >= 30 && h1 - h0 > 30) problem(`открытых файлов и соединений всё больше: ${h0} → ${h1}`);
  if (slowest.ms > 5000) problem(`самый медленный ответ — ${Math.round(slowest.ms)} мс: ${slowest.path}`);
  for (const p of new Set(contractProblems)) problem(`договор с сайтом: ${p}`);
  const last = samples.at(-1);
  const lines = [
    `## Долгий прогон кассы на Rust: ${problems.length ? `ошибок ${problems.length}` : 'без ошибок'}`,
    '',
    `${process.platform}, ${((Date.now() - start) / MIN).toFixed(0)} минут, SEED=${SEED}, запусков кассы ${lives}, последняя жизнь без перезапуска — ${((Date.now() - calmFrom) / MIN).toFixed(0)} минут`,
    '',
    '| | в начале | в конце |',
    '|---|---|---|',
    `| Память, МБ (наибольшая ${Math.max(...samples.map((s) => s.mb))}) | ${mb0} | ${mb1} |`,
    `| Файлы и соединения | ${h0} | ${h1} |`,
    `| Карта зала, мс: половина ответов / 99 из 100 | ${grew((s) => s.p50)[0]} / ${grew((s) => s.p99)[0]} | ${grew((s) => s.p50)[1]} / ${grew((s) => s.p99)[1]} |`,
    `| База, МБ | ${early[0]?.db ?? 0} | ${last?.db ?? 0} |`,
    '',
    `Потоков ${t1}, процессора за последнюю жизнь ${last?.cpu ?? 0} с; самый медленный ответ ${Math.round(slowest.ms)} мс (${slowest.path}, минута ${slowest.at.toFixed(1)}).`,
    '',
    [...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} — ${n}`).join('; '),
    ...(problems.length ? ['', '```', ...problems, '```'] : []),
  ].join('\n');
  console.log(`\n${lines}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines}\n`);
  if (process.env.LONG_OUT) {
    writeFileSync(join(process.env.LONG_OUT, 'long.json'), JSON.stringify({ seed: SEED, samples, problems, counts: [...counts] }));
    writeFileSync(join(process.env.LONG_OUT, 'kassa.log'), readFileSync(join(dir, 'kassa.log')));
  }
}

console.log(`Долгий прогон: ${MINUTES} минут, SEED=${SEED}, ${EXE}`);
try {
  await prepare();
  const works = [cashier(), cashier(), cashier(), selfGuest(), screen(0), screen(1), screen(2), network(), siteLife(), ...pcs.map(keepPc)];
  let nextShift = Date.now() + 20 * MIN * PACE;
  let nextCrash = Date.now() + 2 * MIN * PACE;
  let nextCheck = Date.now() + MIN * PACE;
  let calm = false;
  while (Date.now() < end) {
    await sleep(500);
    if (Date.now() > nextCrash && Date.now() < calmFrom) {
      await crash();
      nextCrash = Date.now() + int(2, 5) * MIN * PACE;
    }
    if (!calm && Date.now() >= calmFrom) {
      calm = true;
      console.log(`${stamp()} сбои закончились (${lives} запусков) — дальше одна жизнь до конца`);
    }
    if (Date.now() > nextShift) {
      await changeShift();
      nextShift = Date.now() + 20 * MIN * PACE;
    }
    if (Date.now() > nextCheck) {
      await alone(() => compare('сверка'));
      const s = await measure();
      samples.push(s);
      if (samples.length % 5 === 1) console.log(`${stamp()} память ${s.mb} МБ, файлов ${s.handles}, карта зала ${s.p50}/${s.p99} мс, база ${s.db} МБ, сессий ${counts.get('сессия') ?? 0}, смен ${money.shifts}, наличных ${money.drawer}`);
      nextCheck = Date.now() + MIN * PACE;
    }
  }
  over = true;
  await Promise.race([Promise.all(works), sleep(20_000)]);
  await finish();
} catch (e) {
  problem(`прогон оборвался: ${(e as Error).stack}`);
}
down = true;
report();
child!?.kill('SIGKILL');
for (const p of pcs) p.sim.close();
await site.close();
await sleep(500);
try {
  rmSync(dir, { recursive: true, force: true });
} catch {
  // Windows ещё держит файлы — машина временная
}
process.exit(problems.length ? 1 : 0);
