import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Db } from '../../src/db.js';
import { Hall, HallError, type Payment, type Purchase } from '../../src/hall.js';

/**
 * Один и тот же вечер на двух серверах (учебник, глава 46): случайные действия кассира, верные и ошибочные. Совпасть должны
 * каждый ответ, список компьютеров, которым послали новое состояние, и все строки базы. После каждой части вечера серверы
 * меняются базами: Node.js продолжает за Rust и наоборот. Повторить набор — SEED=… npm run core:base
 */

const exe = fileURLToPath(new URL(`../target/debug/examples/evening${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
const SEED = Number(process.env.SEED ?? 1);
const EVENINGS = Number(process.env.EVENINGS ?? 6);
const PARTS = 4;
const STEPS = 450;
const MIN = 60_000;

type Step = { op: string; now: number; operator: string; [k: string]: unknown };
type Reply = { ok?: unknown; code?: string; message?: string; broken?: string; changed?: number[] };

const root = mkdtempSync(join(tmpdir(), 'tillo-evening-'));
after(() => rmSync(root, { recursive: true, force: true }));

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

/** Случайные номера для сайта у каждого сервера свои: сверяем вид. Код подключения выдаёт пока только Node.js */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function same(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v ?? null), (k, x: unknown) => (k === 'extId' && x !== '*' ? (assert.match(String(x), UUID), '*') : x));
}
const TABLES = ['pcs', 'tariffs', 'packages', 'sessions', 'session_blocks', 'session_segments', 'shifts', 'money', 'cash_out', 'events'];
function rows(path: string): Record<string, unknown[]> {
  const d = new DatabaseSync(path);
  const out: Record<string, unknown[]> = { site: d.prepare(`SELECT value FROM settings WHERE key = 'pricesFromSite'`).all() };
  for (const t of TABLES) {
    out[t] = d.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all().map((r) => {
      if ('ext_id' in r) assert.match(String(r.ext_id), UUID);
      return { ...r, ...('ext_id' in r ? { ext_id: '*' } : {}), ...(t === 'pcs' ? { pair_code_hash: null, pair_expires: null } : {}) };
    });
  }
  assert.deepEqual(d.prepare('PRAGMA foreign_key_check').all(), []);
  d.close();
  return out;
}

/** Рука Node.js: то же действие на нынешнем сервере */
class Node {
  now = 0;
  private readonly db: Db;
  readonly hall: Hall;
  private pushed = new Set<number>();
  /** Идёт старт: первое обращение к компьютеру — вопрос «сними блокировку», пока он думает, случается meanwhile */
  private asking: { pcId: number; answer: () => Promise<boolean> } | null = null;
  private online = true;

  constructor(path: string) {
    this.db = new Db(path);
    this.hall = new Hall(this.db, { now: () => this.now, tzOffsetMin: 300, licenseKey: '' });
    this.hall.attach({
      isOnline: () => this.online,
      drop: () => {},
      push: (pcId) => {
        this.pushed.add(pcId);
        const a = this.asking;
        this.asking = null;
        return a ? a.answer() : Promise.resolve(true);
      },
    });
  }

  close(): void {
    this.db.close();
  }

  async reply(s: Step): Promise<Reply> {
    this.pushed = new Set();
    const out = await this.said(() => this.run(s));
    return { ...out, changed: [...this.pushed].sort((a, b) => a - b) };
  }

  private async said(f: () => unknown): Promise<Reply> {
    try {
      return { ok: same(await f()) };
    } catch (e) {
      if (e instanceof HallError) return { code: e.code, message: e.message };
      return { broken: (e as Error).message };
    }
  }

  private async run(s: Step): Promise<unknown> {
    const h = this.hall;
    this.now = s.now;
    const a = s as Step & Record<string, never>;
    const { operator } = s;
    switch (s.op) {
      case 'addPc': return h.addPc(a as never, operator).id;
      case 'renamePc': return h.renamePc(a.id, { ...(a as never as { name: string }), zone: a.zone ?? undefined }, operator);
      case 'service': return h.setService(a.id, a.on, operator);
      case 'removePc': return h.removePc(a.id, operator);
      case 'tariff': return h.setTariff(a as never, operator);
      case 'removeTariff': return h.removeTariff(a.zone, operator);
      case 'savePackage': return h.savePackage({ ...(a.package as object), id: a.id ?? undefined } as never, operator);
      case 'removePackage': return h.removePackage(a.id, operator);
      case 'sitePrices': return h.applySitePrices(a as never);
      case 'quote': return h.quote(a.zone, a.purchase);
      case 'openShift': return h.openShift(a as never);
      case 'collect': return h.collectCash(a as never);
      case 'closeShift': return h.closeShift(a as never);
      case 'currentShift': return h.currentShift();
      case 'start': {
        const inner: Reply[] = [];
        let asked = false;
        this.online = a.online;
        this.asking = {
          pcId: a.pcId,
          answer: async () => {
            asked = true;
            for (const m of a.meanwhile as Step[]) inner.push(await this.said(() => this.run(m)));
            return a.answers;
          },
        };
        const started = await this.said(() => h.startSession({ ...(a as object), purchase: a.purchase ?? undefined } as never));
        this.asking = null;
        this.online = true;
        // До компьютера не дошло — это отказ самой кассы
        if (!asked) throw new HallError(started.code!, started.message!);
        return { meanwhile: inner, started: started.code === 'PC_NO_ANSWER' ? { code: started.code, message: '' } : started };
      }
      case 'extend': return h.extendSession(a.id, a as never);
      case 'quoteExtend': return h.quoteExtend(a.id, a.purchase);
      case 'pause': return h.pauseSession(a.id, operator, a.at ?? undefined);
      case 'resume': return h.resumeSession(a.id, operator);
      case 'move':
        this.online = a.online;
        try {
          return await h.moveSession(a.id, a.to, operator);
        } finally {
          this.online = true;
        }
      case 'adjust': return h.adjustSession(a.id, a as never);
      case 'previewStop': return h.previewStop(a.id);
      case 'stop': return h.stopSession(a.id, { payment: a.payment, refundTo: a.refundTo ?? undefined, operator });
      case 'session': return h.session(a.id);
      case 'tick': return { closed: h.tick(), failed: [] };
      default: throw new Error(`нет такого действия: ${s.op}`);
    }
  }
}

/** Касса случайных действий: смотрит на зал Node.js, чтобы чаще попадать в живую сессию, но нарочно и ошибается */
function cashier(r: ReturnType<typeof random>, clock: { t: number }) {
  const { int, pick, chance } = r;
  const names = ['', ' Азиз ', 'Бек «Pro»', '😀'.repeat(50), '\ufeffЛола\u00a0', '\u0085x', 'О\'Нил \\ "ник"\n\t\u0001', 'я'.repeat(120)];
  const zones = ['', 'VIP', 'Общий'];
  const operator = () => pick(['Дильшод', 'Шахзод', '', 'гость']);
  const minute = () => pick([0, 480, 1080, 1320, 1440, int(0, 1440)]);
  const bands = () =>
    Array.from({ length: int(0, 3) }, () => ({ from: minute(), to: minute(), hourlyRate: pick([0, 7000, 9999, 15_000, -1, int(1, 40_000)]), ...(chance(0.4) ? { days: pick([[], [5, 6], [0, 1, 2, 3, 4, 5, 6], [6, 5, 5], [3, 7]]) } : {}) }));
  const tariff = () => ({ zone: pick(zones), hourlyRate: pick([0, 6000, 12_000, 12_345, 20_000, chance(0.1) ? -5 : 8000]), bands: chance(0.5) ? [] : bands() });
  const pack = () => {
    const until = chance(0.4);
    const window = chance(0.4);
    return {
      name: pick(['Ночь', '3 часа', ' Утро ', chance(0.2) ? '  ' : 'День']), zone: pick(['', '', 'VIP']), minutes: until && !chance(0.05) ? null : pick([60, 180, 300, chance(0.1) ? 0 : 1, chance(0.1) ? 4321 : 4320]),
      untilMinute: until ? int(0, 1439) : null, price: pick([0, 25_000, 40_050, int(1, 90_000)]), saleFrom: window ? minute() : null, saleTo: window || chance(0.1) ? minute() : null,
    };
  };
  const buy = (h: Hall): Purchase =>
    pick<() => Purchase>([
      () => ({ mode: 'time', minutes: pick([30, 60, 120, int(1, 400), int(-1, 4400)]) }),
      () => ({ mode: 'amount', amount: pick([5000, 20_000, int(0, 90_000)]) }),
      () => ({ mode: 'package', packageId: pick([...h.listPackages().map((p) => p.id), 99]) }),
    ])();
  const split = (total: number): Payment => {
    if (chance(0.04)) return { cash: total + pick([-100, 1, 5000]) };
    if (chance(0.01)) return { cash: total, balance: 100 };
    const cash = chance(0.5) ? total : int(0, total);
    const card = chance(0.5) ? total - cash : int(0, total - cash);
    return { cash, card, other: total - cash - card };
  };
  const price = (f: () => { amount: number }) => {
    try {
      return f().amount;
    } catch {
      return 1000;
    }
  };

  return function next(n: Node, inside = false): Step {
    const h = n.hall;
    n.now = clock.t += pick([0, 1, 999, 15_000, MIN, int(0, 9 * MIN), chance(0.05) ? int(0, 300 * MIN) : 0]);
    const at = { now: clock.t, operator: operator() };
    const pcs = h.snapshot();
    const live = pcs.filter((p) => p.session);
    const free = pcs.filter((p) => !p.session && !p.service);
    const pcId = () => (chance(0.03) ? 777 : (pick(pcs)?.id ?? 1));
    const id = () => (live.length && !chance(0.07) ? pick(live).session!.id : int(0, 60));
    const shift = h.currentShift();
    const start = (): Step => {
      const pc = free.length && !chance(0.08) ? pick(free).id : pcId();
      const purchase = chance(0.2) ? null : buy(h);
      const amount = purchase ? price(() => h.quote(pcs.find((p) => p.id === pc)?.zone ?? '', purchase)) : chance(0.03) ? 100 : 0;
      const step = { op: 'start', ...at, pcId: pc, guestName: pick(names), purchase, payment: split(amount), online: !chance(0.03), answers: !chance(0.07), meanwhile: [] as Step[] };
      // Компьютер думает — кассир не ждёт. Действия выбираются заранее, по залу до старта
      if (!inside && chance(0.25)) for (let i = int(1, 2); i > 0; i--) step.meanwhile.push(chance(0.4) ? { op: shift ? 'closeShift' : 'openShift', now: clock.t, operator: 'Сменщик', cashCounted: 0, cashStart: 0, note: '' } : next(n, true));
      return step;
    };
    const kinds: Array<[number, () => Step]> = [
      [inside ? 0 : 26, start],
      [8, () => { const [i, purchase] = [id(), buy(h)]; return { op: 'extend', ...at, id: i, purchase, payment: split(price(() => h.quoteExtend(i, purchase))) }; }],
      [2, () => ({ op: 'quoteExtend', ...at, id: id(), purchase: buy(h) })],
      [6, () => ({ op: 'pause', ...at, id: id(), at: chance(0.4) ? clock.t - int(-MIN, 90 * MIN) : null })],
      [8, () => ({ op: 'resume', ...at, id: pick([id(), ...live.filter((p) => p.session!.status === 'paused').map((p) => p.session!.id)]) })],
      [5, () => ({ op: 'move', ...at, id: id(), to: chance(0.7) && free.length ? pick(free).id : pcId(), online: !chance(0.05) })],
      [6, () => ({ op: 'adjust', ...at, id: id(), minutes: pick([5, -5, -30, 60, 0, int(-250, 250)]), reason: pick(['курил', ' сбой игры ', '  ', 'я'.repeat(200)]) })],
      [3, () => ({ op: 'previewStop', ...at, id: id() })],
      [12, () => {
        const i = id();
        const due = price(() => ({ amount: h.previewStop(i).toPay }));
        return { op: 'stop', ...at, id: i, payment: split(due), refundTo: pick([null, null, 'cash', 'card', 'other', chance(0.1) ? 'balance' : null]) };
      }],
      [2, () => ({ op: 'session', ...at, id: id() })],
      [12, () => ({ op: 'tick', ...at })],
      [shift ? 2 : 14, () => (shift && !chance(0.1) ? { op: 'closeShift', ...at, cashCounted: pick([shift.cashExpected, int(-1, 500_000), 0]), note: pick(names) } : { op: 'openShift', ...at, cashStart: pick([0, 100_000, -1]) })],
      [3, () => ({ op: 'collect', ...at, amount: pick([0, 1000, 50_000, int(1, 900_000), shift?.cashExpected ?? 5]), note: pick(names), hideMoney: chance(0.3) })],
      [3, () => ({ op: 'currentShift', ...at })],
      [2, () => ({ op: 'service', ...at, id: pcId(), on: chance(0.3) })],
      [pcs.length < 12 ? 6 : 1, () => ({ op: 'addPc', ...at, name: pick(['ПК ' + int(1, 40), ' VIP-' + int(1, 9), ' ']), zone: pick(zones) })],
      [1, () => ({ op: 'renamePc', ...at, id: pcId(), name: 'ПК ' + int(1, 40), zone: chance(0.5) ? pick(zones) : null })],
      [0.5, () => ({ op: 'removePc', ...at, id: pcId() })],
      [1, () => ({ op: 'tariff', ...at, ...tariff() })],
      [0.4, () => ({ op: 'removeTariff', ...at, zone: pick(['VIP', ' ', 'Нет']) })],
      [1, () => ({ op: 'savePackage', ...at, id: chance(0.3) ? int(1, 9) : null, package: pack() })],
      [0.4, () => ({ op: 'removePackage', ...at, id: int(1, 9) })],
      [0.4, () => ({ op: 'sitePrices', ...at, tariffs: [{ zone: '', hourlyRate: 11_000, bands: [] }, tariff()], packages: Array.from({ length: int(0, 3) }, (_, i) => ({ key: `k${i + int(0, 1) * 3}`, ...pack() })) })],
      [2, () => ({ op: 'quote', ...at, zone: pick(zones), purchase: buy(h) })],
    ];
    let left = r.rnd() * kinds.reduce((sum, [w]) => sum + w, 0);
    return kinds.find(([w]) => (left -= w) < 0)![1]();
  };
}

const seen = new Map<string, number>();

for (let evening = 0; evening < EVENINGS; evening++) {
  test(`вечер ${evening + 1}: одинаковые ответы, экраны и строки базы`, async () => {
    const r = random(SEED * 1000 + evening);
    const clock = { t: Date.UTC(2026, 11, r.int(1, 28), r.int(0, 23), r.int(0, 59), r.int(0, 59), r.int(0, 999)) };
    const next = cashier(r, clock);
    let [node, rust] = [join(root, `${evening}-a.db`), join(root, `${evening}-b.db`)];
    for (let part = 0; part < PARTS; part++) {
      const n = new Node(node);
      const steps: Step[] = [];
      const want: Reply[] = [];
      const go = async (s: Step) => {
        steps.push(s);
        want.push(await n.reply(s));
      };
      if (part === 0) {
        // Пока цен нет — и продавать нечего
        await go({ op: 'addPc', now: clock.t, operator: '', name: 'ПК 1', zone: 'VIP' });
        await go({ op: 'openShift', now: clock.t, operator: 'Дильшод', cashStart: 1000 });
        await go({ op: 'start', now: clock.t, operator: '', pcId: 1, guestName: '', purchase: null, payment: {}, online: true, answers: true, meanwhile: [] });
        await go({ op: 'tariff', now: clock.t, operator: '', zone: '', hourlyRate: 12_000, bands: [] });
      }
      while (steps.length < STEPS) await go(next(n));
      n.close();

      const lines = execFileSync(exe, [rust], { input: steps.map((s) => JSON.stringify(s)).join('\n'), encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split('\n');
      assert.equal(lines.length, steps.length);
      lines.forEach((line, i) => {
        const got = same(JSON.parse(line)) as Reply;
        const about = `SEED=${SEED}, вечер ${evening + 1}, часть ${part + 1}, шаг ${i}: ${JSON.stringify(steps[i])}`;
        // Поломка базы у каждого описана своими словами
        if (want[i].broken && got.broken) got.broken = want[i].broken;
        assert.deepEqual(got, want[i], about);
        const started = (got.ok as { started?: Reply } | null)?.started;
        const key = `${steps[i].op}: ${started ? (started.code ?? 'ок') : (got.code ?? (got.broken ? 'поломка' : 'ок'))}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      });
      assert.deepEqual(rows(rust), rows(node), `SEED=${SEED}, вечер ${evening + 1}, часть ${part + 1}: строки базы`);
      [node, rust] = [rust, node];
    }
  });
}

test('вечера были настоящими: случилось и удачное, и каждый отказ', () => {
  const must = [
    'start: ок', 'start: PC_BUSY', 'start: PC_OFFLINE', 'start: PC_NO_ANSWER', 'start: NO_SHIFT', 'start: NO_TARIFF', 'start: PAYMENT_MISMATCH', 'start: NOT_ON_SALE', 'start: WRONG_ZONE', 'extend: ок', 'extend: UNLIMITED',
    'pause: ок', 'resume: ок', 'move: ок', 'move: WRONG_ZONE', 'adjust: ок', 'adjust: VALIDATION', 'stop: ок', 'stop: PAYMENT_MISMATCH', 'stop: NO_SHIFT', 'stop: NOT_ACTIVE', 'closeShift: ок', 'collect: ок', 'collect: NOT_ENOUGH_CASH', 'sitePrices: ок', 'sitePrices: VALIDATION',
  ];
  console.log([...seen].sort().map(([k, n]) => `${k} ${n}`).join(' · '));
  if (EVENINGS >= 6) assert.deepEqual(must.filter((k) => !seen.has(k)), []);
});

test('сессия гостя с балансом: Rust её не трогает, остальные закрывает', async () => {
  const db = join(root, 'guest.db');
  const n = new Node(db);
  const T = Date.UTC(2026, 11, 1, 12);
  n.now = T;
  n.hall.setTariff({ hourlyRate: 12_000 });
  n.hall.openShift({ cashStart: 0, operator: 'К' });
  const [a, b] = [n.hall.addPc({ name: 'A' }).id, n.hall.addPc({ name: 'B' }).id];
  const guest = n.hall.guests.add({ name: 'Азиз' });
  const hour = { purchase: { mode: 'time' as const, minutes: 60 }, payment: { cash: 12_000 } };
  await n.hall.startSession({ pcId: a, guestId: guest.id, ...hour });
  await n.hall.startSession({ pcId: b, ...hour });
  n.close();
  const steps: Step[] = [
    { op: 'stop', now: T, operator: '', id: 1, payment: {}, refundTo: null },
    { op: 'tick', now: T + 61 * MIN, operator: '' },
  ];
  const [stop, tick] = execFileSync(exe, [db], { input: steps.map((s) => JSON.stringify(s)).join('\n'), encoding: 'utf8' }).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(stop.code, 'NOT_PORTED');
  assert.deepEqual([tick.ok.closed.map((s: { pcName: string }) => s.pcName), tick.ok.failed], [['B'], [1]]);
});
