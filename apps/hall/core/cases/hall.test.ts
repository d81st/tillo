import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Db } from '../../src/db.js';
import { Hall, HallError, type Payment, type Purchase } from '../../src/hall.js';
import { Staff } from '../../src/staff.js';

/**
 * Один и тот же вечер на двух серверах (учебник, глава 46): случайные действия кассира, верные и ошибочные. Совпасть должны
 * каждый ответ, список компьютеров, которым послали новое состояние, и все строки базы. После каждой части вечера серверы
 * меняются базами: Node.js продолжает за Rust и наоборот. Повторить набор — SEED=… npm run core:base
 */

const exe = process.env.EVENING_EXE ?? fileURLToPath(new URL(`../target/debug/examples/evening${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
const SEED = Number(process.env.SEED ?? 1);
const EVENINGS = Number(process.env.EVENINGS ?? 6);
const PARTS = 4;
const STEPS = Number(process.env.STEPS ?? 450);
const MIN = 60_000;

type Step = { op: string; now: number; operator: string; [k: string]: unknown };
type Reply = { screens?: unknown[]; ok?: unknown; code?: string; message?: string; broken?: string; changed?: number[] };

/** Поломку базы Node.js и Rust называют разными словами; важно, что сломалось у обоих, — в самом действии и в том, что шло «тем временем» */
function sameTrouble(want: any, got: any): void {
  if (!want || !got || typeof want !== 'object' || typeof got !== 'object') return;
  if (want.broken && got.broken) got.broken = want.broken;
  for (const k of Object.keys(want)) sameTrouble(want[k], got[k]);
}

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

/** Случайные номера для сайта у каждого сервера свои: сверяем вид.*/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Номер дал сайт — он у обоих один и тот же */
const own = (id: unknown): string => {
  const s = String(id);
  if (/^(site|online)-\d+$/.test(s)) return s;
  assert.match(s, UUID);
  return '*';
};
function same(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v ?? null), (k, x: unknown) => (k === 'session' && x && typeof x === 'object' && 'spent' in x ? { ...x, id: '*' } : k === 'exitPin' && x ? { ...x, salt: '*', hash: '*' } : k === 'sessionId' && typeof x === 'string' && x !== '*' ? own(x) : k === 'key' && x !== '*' ? (assert.match(String(x), /^[\w-]{43}$/), '*') : k === 'extId' && x !== '*' ? own(x) : k === 'token' && x !== '*' ? (assert.match(String(x), /^[\w-]{43}$/), '*') : x));
}
const TABLES = ['pcs', 'tariffs', 'packages', 'sessions', 'session_blocks', 'session_segments', 'shifts', 'money', 'cash_out', 'events', 'guests', 'guest_ops', 'online_topups', 'bookings', 'bar_products', 'bar_sales', 'bar_items', 'staff', 'staff_tokens', 'link_breaks', 'games', 'game_launches'];
function rows(path: string): Record<string, unknown[]> {
  const d = new DatabaseSync(path);
  const out: Record<string, unknown[]> = {
    settings: d.prepare(`SELECT key, value FROM settings WHERE key IN ('pricesFromSite', 'bonusTiers', 'discountRules', 'referralRules', 'guestRules', 'bookingRules', 'operatorRights', 'aliveAt', 'wifiAllowed', 'screenshots', 'cleanupAccounts', 'cleanupApps', 'exitPin', 'appsControl', 'clubName', 'enroll') ORDER BY key`).all().map((r) => ({
      ...r,
      ...(r.key === 'exitPin' ? { value: same({ exitPin: JSON.parse(String(r.value)) }) } : r.key === 'enroll' ? { value: { ...JSON.parse(String(r.value)), code: '*' } } : {}),
    })),
  };
  for (const t of TABLES) {
    out[t] = d.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all().map((r) => {
      // У ПИН своя случайная соль: сверяем вид, а подходит ли он — проверяют входы после обмена базами
      for (const [k, look] of [['pin_hash', /^s1:[\w+/]{22}==:[\w+/]{43}=$/], ['password_hash', /^s1:[\w+/]{22}==:[\w+/]{43}=$/], ['token_hash', /^[0-9a-f]{64}$/], ['key_hash', /^[0-9a-f]{64}$/], ['pair_code_hash', /^[0-9a-f]{64}$/]] as const) {
        if (!r[k]) continue;
        assert.match(String(r[k]), look);
        r[k] = '*';
      }
      return { ...r, ...('ext_id' in r ? { ext_id: own(r.ext_id) } : {}) };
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
  readonly staff: Staff;
  /** Кто сейчас не на связи и с какого момента */
  private offline = new Map<number, number | null>();
  /** Что ушло на компьютеры за это действие: последнее состояние каждого */
  private pushed = new Map<number, unknown>();
  /** Коды и ключи, выданные за этот запуск: у каждого сервера они свои */
  private readonly codes = new Map<number, string>();
  private readonly keys = new Map<number, string>();
  /** Идёт старт: первое обращение к компьютеру — вопрос «сними блокировку», пока он думает, случается meanwhile */
  private asking: { pcId: number; answer: () => Promise<boolean> } | null = null;
  private online = true;

  constructor(path: string) {
    this.db = new Db(path);
    this.hall = new Hall(this.db, { now: () => this.now, tzOffsetMin: 300, licenseKey: '', wake: async () => 1, wakeWaitMs: 0 });
    this.staff = new Staff(this.db, () => this.now);
    this.hall.attach({
      isOnline: (pcId) => this.online && !this.offline.has(pcId),
      lostAt: (pcId) => this.offline.get(pcId) ?? null,
      drop: () => {},
      push: (pcId, state) => {
        this.pushed.set(pcId, state);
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
    this.pushed = new Map();
    const out = await this.said(() => this.run(s));
    // Пока компьютер думал над стартом, часы ушли: наигранное сверяем на конец действия — его и так обновляют отдельно
    for (const now of this.hall.spentNow()) {
      const session = (this.pushed.get(now.pcId) as { session?: { spent?: object | null } } | undefined)?.session;
      if (session?.spent) session.spent = { minutes: now.minutes, sum: now.sum };
    }
    const screens = [...this.pushed].sort(([a], [b]) => a - b);
    return { ...out, screens: same(screens) as unknown[], changed: screens.map(([id]) => id) };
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
      case 'addPc': {
        const pc = h.addPc(a as never, operator);
        this.codes.set(pc.id, pc.code);
        return pc.id;
      }
      case 'renamePc': return h.renamePc(a.id, { ...(a as never as { name: string }), zone: a.zone ?? undefined, mac: a.mac ?? undefined }, operator);
      case 'service': return h.setService(a.id, a.on, operator);
      case 'removePc': return h.removePc(a.id, operator);
      case 'tariff': return h.setTariff(a as never, operator);
      case 'removeTariff': return h.removeTariff(a.zone, operator);
      case 'savePackage': return h.savePackage({ ...(a.package as object), id: a.id ?? undefined } as never, operator);
      case 'removePackage': return h.removePackage(a.id, operator);
      case 'sitePrices': return h.applySitePrices(a as never);
      case 'quote': return h.quote(a.zone, a.purchase, s.now, a.guestId);
      case 'openShift': return h.openShift(a as never);
      case 'collect': return h.collectCash(a as never);
      case 'closeShift': return h.closeShift(a as never);
      case 'currentShift': return h.currentShift();
      case 'start':
      case 'login': {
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
        const started = await this.said(() =>
          s.op === 'login' ? h.guestLogin(a.pcId, a.login, a.pin, a.accept) : h.startSession({ ...(a as object), guestId: a.guestId ?? undefined, bookingId: a.bookingId ?? undefined, purchase: a.purchase ?? undefined } as never),
        );
        this.asking = null;
        this.online = true;
        // До компьютера не дошло — это отказ самой кассы; у гостя — ещё и возвращение в свою же сессию
        if (!asked && started.ok) return started.ok;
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
          return await h.moveSession(a.id, a.to, operator, a.ignoreBooking);
        } finally {
          this.online = true;
        }
      case 'adjust': return h.adjustSession(a.id, a as never);
      case 'previewStop': return h.previewStop(a.id);
      case 'stop': return h.stopSession(a.id, { payment: a.payment, refundTo: a.refundTo ?? undefined, operator });
      case 'session': return h.session(a.id);
      case 'tick': return { closed: h.tick(), failed: [] };
      case 'bookingRules': return h.setBookingRules(a.rules, operator);
      case 'book': return h.createBooking({ ...(a.booking as object), operator } as never);
      case 'cancelBooking': return h.cancelBooking(a.id, operator);
      case 'bookings': return h.bookings.list(a.from, a.to);
      case 'bookingOf': return [h.bookings.holdFor(a.id), h.bookings.nextFor(a.id)];
      case 'catalog': return h.bar.applyCatalog(a.list);
      case 'sell': return h.bar.sell({ ...(a.sale as object), operator } as never);
      case 'products': return h.bar.products();
      case 'sales': return h.bar.recent(30);
      case 'addStaff': return this.staff.create(a.staff, operator);
      case 'editStaff': return this.staff.update(a.id, a.edit, operator);
      case 'enter': return this.staff.login(a.login, a.password);
      case 'who': return this.staff.byToken(a.token);
      case 'leave': return this.staff.logout(a.token);
      case 'loginKind': return [this.staff.kindOf(a.login), this.staff.canLoginOffline(a.login)];
      case 'saveSiteStaff': return this.staff.saveCloud(a.user, a.password);
      case 'siteStaff': return this.staff.applyCloudList(a.list);
      case 'dropSiteStaff': return this.staff.dropCloud();
      case 'staff': return [this.staff.isEmpty(), this.staff.list()];
      case 'rights': return h.setOperatorRights(a.rights, operator);
      case 'linkLost': return h.linkLost(a.id, a.at, a.power);
      case 'linkBack': return h.links.back(a.id);
      case 'started': return h.links.started(a.restored);
      case 'linkHistory': return h.links.history(a.days);
      case 'drops': return [...h.links.dropsToday()].sort(([x], [y]) => x - y);
      case 'pauseOffline': {
        this.offline = new Map((a.offline as Array<{ pcId: number; since: number | null }>).map((o) => [o.pcId, o.since]));
        const list = h.offlineSessions();
        const { sessions } = await h.pauseOffline({ ids: a.ids ?? undefined, operator });
        this.offline.clear();
        return { list, paused: sessions };
      }
      case 'claim': {
        const code = a.kind === 'own' ? this.codes.get(a.id) : a.kind === 'hall' ? h.enrollment?.code : undefined;
        const paired = h.claimPairCode(code ?? 'нет', a.machine, a.version);
        if (paired) this.keys.set(paired.pcId, paired.key);
        return paired;
      }
      case 'newCode': {
        const c = h.newPairCode(a.id);
        this.codes.set(a.id, c.code);
        return c.expiresAt;
      }
      case 'enroll': return (({ code: _, ...e }) => e)(h.startEnrollment(a.zone, operator));
      case 'stopEnroll': return h.stopEnrollment(operator);
      case 'enrollment': return h.enrollment && (({ code: _, ...e }) => e)(h.enrollment);
      case 'hello': {
        const pc = h.pcByKey(this.keys.get(a.id) ?? 'нет', a.machine, a.version);
        if (pc) h.links.back(pc.id);
        return pc && [pc.id, pc.name];
      }
      case 'importPcs': return h.importPcs(a.text, { dryRun: a.dryRun, operator });
      case 'switch': return ({ wifi: () => h.setWifiAllowed(a.on, operator), screenshots: () => h.setScreenshotsAllowed(a.on, operator), cleanupAccounts: () => h.setCleanupAccounts(a.on, operator), cleanupApps: () => h.setCleanupApps(a.on, operator) } as Record<string, () => void>)[a.what]();
      case 'exitPin': return h.setExitPin(a.pin, operator);
      case 'apps': return h.setAppsControl(a.rules, operator);
      case 'clubName': return h.setClubName(a.name);
      case 'hardware': return h.noteHardware(a.id, a.told);
      case 'checkHardware': return h.checkHardware(a.id, operator);
      case 'hardwareList': return h.hardware.list();
      case 'mute': return h.setMuted(a.id, a.on, operator);
      case 'call': return h.callAdmin(a.id);
      case 'answerCall': return h.ackCall(a.id, operator);
      case 'saveGame': return a.id ? h.updateGame(a.id, a.game, operator) : h.addGame(a.game, operator);
      case 'removeGame': return h.removeGame(a.id, operator);
      case 'launched': {
        // Границы времени запуска у нынешней кассы проверяет связь (agents.ts)
        const at = a.at !== null && a.at <= s.now + 60_000 && a.at >= s.now - 7 * 86_400_000 ? Math.min(a.at, s.now) : s.now;
        return h.games.recordLaunch(a.game, a.id, at);
      }
      case 'spentNow': return h.spentNow();
      case 'events': return h.events(30);
      case 'shifts': return h.lastShifts(10);
      case 'closed': return h.closedSessions(20, a.shift ?? undefined);
      case 'report': return h.shiftReport(a.id, operator);
      case 'logout': return h.guestLogout(a.pcId);
      case 'addGuest': return h.addGuest(a.guest, operator);
      case 'editGuest': return h.editGuest(a.id, a.edit, operator);
      case 'renewGuest': {
        const g = h.guests.renew(a.id);
        h.note('guest.renew', operator, { guest: g.name });
        return g;
      }
      case 'topUp': return h.topUpGuest(a.id, a as never);
      case 'payOut': return h.payOutGuest(a.id, a as never);
      case 'lend': return h.lendToGuest(a.id, { amount: a.amount ?? undefined, operator });
      case 'saveOnline': return h.saveOnlineTopup({ ...(a.topup as object), createdBy: operator } as never);
      case 'updateOnline': return h.updateOnlineTopup(a.id, a.status).credited;
      case 'online': return h.onlineTopup(a.id);
      case 'waitingOnline': return h.waitingOnlineTopups();
      case 'guestCard': return h.guestCard(a.id);
      case 'guests': return h.guestList(a.q, 100);
      case 'bonusTiers': return h.setBonusTiers(a.tiers, operator);
      case 'discountRules': return h.setDiscountRules(a.rules, operator);
      case 'referralRules': return h.setReferralRules(a.rules, operator);
      case 'guestRules': return h.setGuestRules(a.rules, operator);
      case 'siteCredit': return h.guests.applyCloudCredit(a.list);
      case 'importGuests': return h.guests.importFromSite(a.list);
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
  const split = (total: number, balance = 0): Payment => {
    if (balance > 0 && chance(0.7)) {
      const b = Math.min(total, chance(0.8) ? balance : int(0, balance + 100));
      return { cash: total - b, balance: b };
    }
    if (chance(0.04)) return { cash: total + pick([-100, 1, 5000]) };
    if (chance(0.01)) return { cash: total, balance: 100 };
    const cash = chance(0.5) ? total : int(0, total);
    const card = chance(0.5) ? total - cash : int(0, total - cash);
    return { cash, card, other: total - cash - card };
  };
  const logins = ['user1', ' User2 ', 'user3', 'a', 'user-4', 'юзер'];
  const LISTS: Array<(n: number) => string> = [
    (n) => `Название;Зона;MAC\nПК ${n};VIP;aa-bb-cc-dd-ee-ff\r\n${n + 1}\t\tAABBCCDDEE01\n`, (n) => `ПК ${n}\nПК ${n} VIP-1\n10.0.0.1 7 VIP\nстойка`, (n) => `ПК ${n};A\nпк ${n};B`, () => '\n имя \n', () => ';aa:bb:cc:dd:ee:ff\n' + 'я'.repeat(41), (n) => `ПК ${n},Общий\nПК ${n + 50},${'z'.repeat(31)}`,
  ];
  const people = ['own', ' BOSS ', 'kassir', 'x'];
  const siteUser = () => ({ userId: int(1, 3), login: pick(people), name: pick(['С сайта', 'Другое имя']), role: pick(['admin', 'operator']), version: pick(['1', '2']) });
  const pin = () => (chance(0.8) ? '1111' : pick(['2222', '12', '12345678', '１１１１']));
  const phone = () => pick(['', '+998 90 123-45-67', '901234567', '+998931112233', '7'.repeat(30)]);
  const referrer = () => (chance(0.5) ? '' : pick(['user1', ' USER2', '1234567', '931112233', 'нет-такого']));
  const tiers = (max: number) => Array.from({ length: int(0, 3) }, () => ({ from: pick([1, 10_000, 50_000, 100_000]), percent: chance(0.9) ? int(1, 30) : max }));
  const edit = () => ({
    ...(chance(0.3) ? { name: pick(['Новое имя', '  ']) } : {}), ...(chance(0.3) ? { phone: phone() } : {}), ...(chance(0.3) ? { login: pick([...logins, null, '']) } : {}),
    ...(chance(0.3) ? { pin: pick([pin(), null, '']) } : {}), ...(chance(0.3) ? { active: chance(0.8) } : {}), ...(chance(0.4) ? { creditLimit: pick([0, 30_000, 100_000, -1]) } : {}), ...(chance(0.3) ? { referrer: referrer() } : {}),
  });
  const price = (f: () => { amount: number }) => {
    try {
      return f().amount;
    } catch {
      return 1000;
    }
  };

  return function next(n: Node, inside = false): Step {
    const h = n.hall;
    n.now = clock.t += pick([0, 1, 999, 15_000, MIN, int(0, 9 * MIN), chance(0.05) ? int(0, 300 * MIN) : 0, chance(0.01) ? 1500 * MIN : 0]);
    const at = { now: clock.t, operator: operator() };
    const pcs = h.snapshot();
    const live = pcs.filter((p) => p.session);
    const free = pcs.filter((p) => !p.session && !p.service);
    // Выключенный компьютер с известным адресом касса сначала включает по сети — это проверяет связь, а не зал
    const online = (id: number) => !!pcs.find((p) => p.id === id)?.mac || !chance(0.03);
    const pcId = () => (chance(0.03) ? 777 : (pick(pcs)?.id ?? 1));
    const id = () => (live.length && !chance(0.07) ? pick(live).session!.id : int(0, 60));
    const shift = h.currentShift();
    const guests = h.guests.list();
    const guest = () => (guests.length && !chance(0.03) ? pick(guests).id : 555);
    const balanceOf = (g: number | null | undefined) => guests.find((x) => x.id === g)?.balance ?? 0;
    const guestIn = (session: number) => live.find((p) => p.session!.id === session)?.session!.guestId;
    const booked = h.bookings.list(clock.t - 60 * MIN, clock.t + 600 * MIN, false);
    const meanwhile = (): Step[] => {
      // Компьютер думает — кассир не ждёт. Действия выбираются заранее, по залу до старта
      if (inside || !chance(0.25)) return [];
      return Array.from({ length: int(1, 2) }, () => (chance(0.4) ? { op: shift ? 'closeShift' : 'openShift', now: clock.t, operator: 'Сменщик', cashCounted: 0, cashStart: 0, note: '' } : next(n, true)));
    };
    const start = (): Step => {
      const pc = free.length && !chance(0.08) ? pick(free).id : pcId();
      const purchase = chance(0.2) ? null : buy(h);
      const hold = booked.find((b) => b.pcId === pc);
      const guestId = hold?.guestId && chance(0.5) ? hold.guestId : chance(0.5) ? guest() : null;
      const bookingId = hold && chance(0.6) ? hold.id : chance(0.02) ? int(1, 30) : null;
      const amount = purchase ? price(() => h.quote(pcs.find((p) => p.id === pc)?.zone ?? '', purchase, clock.t, guestId)) : chance(0.03) ? 100 : 0;
      const step = { op: 'start', ...at, pcId: pc, guestName: pick(names), guestId, bookingId, ignoreBooking: chance(0.2), purchase, payment: split(amount, balanceOf(guestId)), online: online(pc), answers: !chance(0.07) };
      return { ...step, meanwhile: meanwhile() };
    };
    const kinds: Array<[number, () => Step]> = [
      [inside ? 0 : 26, start],
      [8, () => { const [i, purchase] = [id(), buy(h)]; return { op: 'extend', ...at, id: i, purchase, payment: split(price(() => h.quoteExtend(i, purchase)), balanceOf(guestIn(i))) }; }],
      [2, () => ({ op: 'quoteExtend', ...at, id: id(), purchase: buy(h) })],
      [6, () => ({ op: 'pause', ...at, id: id(), at: chance(0.4) ? clock.t - int(-MIN, 90 * MIN) : null })],
      [8, () => ({ op: 'resume', ...at, id: pick([id(), ...live.filter((p) => p.session!.status === 'paused').map((p) => p.session!.id)]) })],
      [5, () => ({ op: 'move', ...at, id: id(), to: chance(0.7) && free.length ? pick(free).id : pcId(), online: !chance(0.05), ignoreBooking: chance(0.3) })],
      [6, () => ({ op: 'adjust', ...at, id: id(), minutes: pick([5, -5, -30, 60, 0, int(-250, 250)]), reason: pick(['курил', ' сбой игры ', '  ', 'я'.repeat(200)]) })],
      [3, () => ({ op: 'previewStop', ...at, id: id() })],
      [12, () => {
        const i = id();
        const due = price(() => ({ amount: h.previewStop(i).toPay }));
        return { op: 'stop', ...at, id: i, payment: split(due, balanceOf(guestIn(i))), refundTo: pick([null, null, 'cash', 'card', 'other', chance(guestIn(i) ? 0.9 : 0.1) ? 'balance' : null]) };
      }],
      [2, () => ({ op: 'session', ...at, id: id() })],
      [12, () => ({ op: 'tick', ...at })],
      [shift ? 2 : 14, () => (shift && !chance(0.1) ? { op: 'closeShift', ...at, cashCounted: pick([shift.cashExpected, int(-1, 500_000), 0]), note: pick(names) } : { op: 'openShift', ...at, cashStart: pick([0, 100_000, -1]) })],
      [3, () => ({ op: 'collect', ...at, amount: pick([0, 1000, 50_000, int(1, 900_000), shift?.cashExpected ?? 5]), note: pick(names), hideMoney: chance(0.3) })],
      [3, () => ({ op: 'currentShift', ...at })],
      [2, () => ({ op: 'service', ...at, id: pcId(), on: chance(0.3) })],
      [pcs.length < 12 ? 6 : 1, () => ({ op: 'addPc', ...at, name: pick(['ПК ' + int(1, 40), ' VIP-' + int(1, 9), ' ']), zone: pick(zones), mac: pick(['', '', 'aa-bb-cc-dd-ee-0' + int(0, 9), 'AABBCCDDEEFF', 'не mac']) })],
      [1, () => ({ op: 'renamePc', ...at, id: pcId(), name: 'ПК ' + int(1, 40), zone: chance(0.5) ? pick(zones) : null, mac: chance(0.3) ? pick(['', 'aa:bb:cc:dd:ee:ff', 'aabb']) : null })],
      [0.5, () => ({ op: 'removePc', ...at, id: pcId() })],
      [1, () => ({ op: 'tariff', ...at, ...tariff() })],
      [0.4, () => ({ op: 'removeTariff', ...at, zone: pick(['VIP', ' ', 'Нет']) })],
      [1, () => ({ op: 'savePackage', ...at, id: chance(0.3) ? int(1, 9) : null, package: pack() })],
      [0.4, () => ({ op: 'removePackage', ...at, id: int(1, 9) })],
      [0.4, () => ({ op: 'sitePrices', ...at, tariffs: [{ zone: '', hourlyRate: 11_000, bands: [] }, tariff()], packages: Array.from({ length: int(0, 3) }, (_, i) => ({ key: `k${i + int(0, 1) * 3}`, ...pack() })) })],
      [2, () => ({ op: 'quote', ...at, zone: pick(zones), guestId: chance(0.5) ? guest() : null, purchase: buy(h) })],
      [guests.length < 10 ? 4 : 0.2, () => ({ op: 'addGuest', ...at, guest: { name: pick(['Азиз', ' Лола ', 'я'.repeat(90), '', 'Бек']), phone: phone(), login: chance(0.7) ? pick(logins) : null, pin: chance(0.6) ? pin() : '', referrer: referrer() } })],
      [2, () => ({ op: 'editGuest', ...at, id: guest(), edit: edit() })],
      [0.5, () => ({ op: 'renewGuest', ...at, id: guest() })],
      [7, () => ({ op: 'topUp', ...at, id: guest(), payment: chance(0.05) ? { cash: 5000, balance: 5 } : split(pick([0, 1000, 20_000, 50_000, 100_000, int(1, 200_000)])), note: pick(names), confirmed: chance(0.5) })],
      [4, () => {
        const g = pick(guests);
        const all = g ? g.balance - g.bonus - g.debt : 5;
        return { op: 'payOut', ...at, id: g?.id ?? 1, amount: pick([all, all, int(1, Math.max(1, all)), 1, all + 1, 0]), method: pick(['cash', 'card', 'other']), note: pick(names) };
      }],
      [2, () => ({ op: 'lend', ...at, id: guest(), amount: chance(0.4) ? null : pick([0, 5000, int(1, 60_000)]) })],
      [1.5, () => ({ op: 'saveOnline', ...at, topup: { id: int(1, 40), guestId: guest(), amount: pick([10_000, 77_777, 100_000]), payUrl: 'https://pay.example/' + int(1, 9), status: 'pending', test: chance(0.5), expiresAt: chance(0.5) ? clock.t + MIN : null } })],
      [2, () => ({ op: 'updateOnline', ...at, id: int(1, 40), status: pick(['paid', 'paid', 'expired', 'pending']) })],
      [0.5, () => ({ op: 'online', ...at, id: int(1, 40) })],
      [0.3, () => ({ op: 'waitingOnline', ...at })],
      [inside ? 0 : 4, () => {
        const pc = free.length && !chance(0.2) ? pick(free).id : pcId();
        return { op: 'login', ...at, pcId: pc, login: pick([...guests.filter((g) => g.hasPin && g.login !== 'rare').map((g) => g.login!), 'NoBody']), pin: pin(), accept: chance(0.6), online: online(pc), answers: !chance(0.07), meanwhile: meanwhile() };
      }],
      [3, () => ({ op: 'logout', ...at, pcId: pick(live.filter((p) => p.session!.guestId))?.id ?? pcId() })],
      [2, () => ({ op: 'guestCard', ...at, id: guest() })],
      [1, () => ({ op: 'guests', ...at, q: pick(['', ' АЗИЗ', '901', 'user', '99890', 'нет']) })],
      [0.5, () => ({ op: 'bonusTiers', ...at, tiers: tiers(120) })],
      [0.5, () => ({ op: 'discountRules', ...at, rules: { tiers: tiers(55), packages: chance(0.5), since: chance(0.3) ? clock.t - int(0, 600 * MIN) : null } })],
      [0.5, () => ({ op: 'referralRules', ...at, rules: { inviterBonus: pick([0, 10_000]), friendBonus: pick([0, 5000]), minTopup: pick([0, 20_000, chance(0.1) ? -1 : 0]) } })],
      [0.5, () => ({ op: 'guestRules', ...at, rules: { minTopup: pick([0, 0, 1000]), confirmTopup: pick([0, 0, 100_000, 500]), expireDays: pick([0, 1, chance(0.1) ? 9999 : 0]), loginIdleSec: pick([0, 60]), monitorOffMin: 5, rulesText: pick(['', '', ' Не курить\r\n😀 ', 'я'.repeat(4001)]) } })],
      [0.5, () => ({ op: 'siteCredit', ...at, list: [{ extId: 'site-' + int(1, 5), level: 'Золотой', limit: pick([0, 50_000, 200_000_000]) }, { extId: 'site-9', level: '', limit: 5 }] })],
      [0.3, () => ({ op: 'importGuests', ...at, list: [{ extId: 'site-' + int(1, 5), name: pick(['', 'С сайта']), phone: '+998 (90) 123-45-67', balance: pick([-5, 0, 30_000]) }] })],
      [7, () => {
        const from = clock.t + pick([-10 * MIN, 0, 20 * MIN, int(-6 * MIN, 200 * MIN), chance(0.05) ? 31 * 1440 * MIN : MIN]);
        const to = from + pick([10 * MIN, 15 * MIN, 60 * MIN, int(15 * MIN, 300 * MIN), chance(0.1) ? 13 * 60 * MIN : 60 * MIN]);
        const which = chance(0.7) ? { pcIds: Array.from({ length: int(0, 3) }, pcId) } : { zone: pick(zones), count: int(0, 3) };
        return { op: 'book', ...at, booking: { ...which, from, to, guestId: chance(0.4) ? (pick(guests)?.id ?? null) : null, guestName: pick(names), phone: phone(), note: pick(names) } };
      }],
      [2, () => ({ op: 'cancelBooking', ...at, id: pick(booked)?.id ?? int(1, 20) })],
      [0.4, () => ({ op: 'bookingRules', ...at, rules: { holdBeforeMin: pick([0, 30, 60, chance(0.1) ? 241 : 5]), noShowMin: pick([0, 5, 15]) } })],
      [1, () => ({ op: 'bookings', ...at, from: clock.t - 600 * MIN, to: clock.t + 600 * MIN })],
      [1, () => ({ op: 'bookingOf', ...at, id: pcId() })],
      [0.6, () => ({ op: 'catalog', ...at, list: Array.from({ length: int(0, 5) }, (_, i) => ({ id: i + 1, name: pick(['Кола', 'Вода 0,5', 'я'.repeat(90)]), price: pick([0, 5000, 7500]), category: pick(['', 'Напитки']), trackStock: chance(0.6), stock: int(-1, 30) })) })],
      [6, () => {
        const goods = h.bar.products();
        const items = Array.from({ length: int(chance(0.05) ? 0 : 1, 3) }, () => ({ productId: chance(0.04) ? 99 : (pick(goods)?.id ?? 1), qty: pick([1, 1, 2, chance(0.1) ? int(0, 100) : 1]) }));
        const total = items.reduce((sum, i) => sum + (goods.find((p) => p.id === i.productId)?.price ?? 0) * i.qty, 0);
        const sessionId = chance(0.4) ? Math.max(1, id()) : null;
        const guestId = chance(0.4) ? guest() : null;
        return { op: 'sell', ...at, sale: { items, payment: split(total, balanceOf(guestId ?? (sessionId && guestIn(sessionId)))), sessionId, guestId } };
      }],
      [0.4, () => ({ op: 'products', ...at })],
      [0.6, () => ({ op: 'sales', ...at })],
      [0.5, () => ({ op: 'addStaff', ...at, staff: { login: pick(people), name: pick(['Дильшод', ' ', 'я'.repeat(70)]), password: pick(['secret', 'short', 'пароль1']), role: pick(['admin', 'operator']) } })],
      [0.6, () => ({ op: 'editStaff', ...at, id: int(1, 5), edit: { ...(chance(0.4) ? { name: pick(['Новый', '']) } : {}), ...(chance(0.4) ? { role: pick(['admin', 'operator']) } : {}), ...(chance(0.4) ? { active: chance(0.6) } : {}), ...(chance(0.2) ? { password: pick(['secret', '12345']) } : {}) } })],
      [1, () => ({ op: 'enter', ...at, login: pick(people), password: pick(['secret', 'secret', 'мимо']) })],
      [0.4, () => ({ op: 'loginKind', ...at, login: pick(people) })],
      [0.3, () => ({ op: 'saveSiteStaff', ...at, user: siteUser(), password: 'secret' })],
      [0.3, () => ({ op: 'siteStaff', ...at, list: Array.from({ length: int(0, 3) }, siteUser) })],
      [0.1, () => ({ op: 'dropSiteStaff', ...at })],
      [0.4, () => ({ op: 'staff', ...at })],
      [0.3, () => ({ op: 'rights', ...at, rights: { revenue: chance(0.5), payout: chance(0.5), free: chance(0.5), fine: chance(0.5), credit: chance(0.5), collect: chance(0.5) } })],
      [3, () => ({ op: 'linkLost', ...at, id: pcId(), at: clock.t - int(0, 20_000), power: chance(0.2) })],
      [3, () => ({ op: 'linkBack', ...at, id: pcId() })],
      [0.2, () => ({ op: 'started', ...at, restored: chance(0.3) })],
      [1, () => ({ op: 'linkHistory', ...at, days: pick([1, 7]) })],
      [1, () => ({ op: 'drops', ...at })],
      [1, () => ({ op: 'pauseOffline', ...at, offline: pcs.filter(() => chance(0.4)).map((p) => ({ pcId: p.id, since: chance(0.7) ? clock.t - int(0, 60 * MIN) : null })), ids: chance(0.3) ? [id(), id()] : null })],
      [2, () => ({ op: 'claim', ...at, kind: pick(['own', 'own', 'hall', 'bad']), id: pcId(), machine: pick(['DESK-1 · Admin', 'DESK-2', 'я'.repeat(120), '']), version: pick(['1.0', '2.0', '']) })],
      [0.6, () => ({ op: 'newCode', ...at, id: pcId() })],
      [0.4, () => ({ op: 'enroll', ...at, zone: pick(zones) })],
      [0.1, () => ({ op: 'stopEnroll', ...at })],
      [0.4, () => ({ op: 'enrollment', ...at })],
      [1.5, () => ({ op: 'hello', ...at, id: pcId(), machine: 'DESK-' + int(1, 3), version: pick(['1.0', '2.0', '']) })],
      [0.5, () => ({ op: 'importPcs', ...at, text: pick(LISTS)(int(1, 40)), dryRun: chance(0.4) })],
      [0.5, () => ({ op: 'switch', ...at, what: pick(['wifi', 'screenshots', 'cleanupAccounts', 'cleanupApps']), on: chance(0.5) })],
      [0.1, () => ({ op: 'exitPin', ...at, pin: pick([null, '123456', '123']) })],
      [0.4, () => ({ op: 'apps', ...at, rules: { allowOnly: chance(0.5), allowedApps: pick([[], [' C:\\Games\\ ', 'C:\\Games', 'd:\\x.exe', ' '], ['Games']]) } })],
      [0.2, () => ({ op: 'clubName', ...at, name: pick(names) })],
      [3, () => ({ op: 'hardware', ...at, id: pcId(), told: { cpu: pick(['i5-12400F', 'i5-12400F', 'i3', '']), gpu: pick(['RTX 3060', 'RTX 3060', 'GT 710', '']), ramMb: pick([16_384, 16_384, 8192, 0]), disks: pick([[{ name: 'SSD', gb: 1000 }, { name: 'HDD', gb: 500 }], [{ name: 'HDD', gb: 500 }, { name: 'SSD', gb: 1000 }], [{ name: 'SSD', gb: 1000 }], []]) } })],
      [1, () => ({ op: 'checkHardware', ...at, id: pcId() })],
      [1, () => ({ op: 'hardwareList', ...at })],
      [1.5, () => ({ op: 'mute', ...at, id: live.length && chance(0.8) ? pick(live).id : pcId(), on: chance(0.7) })],
      [1.5, () => ({ op: 'call', ...at, id: pcId() })],
      [1, () => ({ op: 'answerCall', ...at, id: pcId() })],
      [0.8, () => ({ op: 'saveGame', ...at, id: chance(0.4) ? int(1, 6) : null, game: { name: pick(['CS2', 'dota', ' ', 'я'.repeat(90)]), category: pick(['', 'Шутеры']), kind: pick(['steam', 'epic', 'exe']), launch: pick(['730', '570', 'Fortnite', 'C:\\g.exe', '']), args: pick(['', ' -w ']), zones: pick([[], ['VIP', ' VIP ', ''], ['Общий']]) } })],
      [0.3, () => ({ op: 'removeGame', ...at, id: int(1, 6) })],
      [0.8, () => ({ op: 'launched', ...at, id: pcs[0]?.id ?? 1, game: int(1, 6), at: pick([null, clock.t - MIN, clock.t + MIN, clock.t + 2 * MIN, clock.t - 8 * 1440 * MIN]) })],
      [1, () => ({ op: 'spentNow', ...at })],
      [0.6, () => ({ op: 'events', ...at })],
      [0.4, () => ({ op: 'shifts', ...at })],
      [0.4, () => ({ op: 'closed', ...at, shift: chance(0.5) ? int(1, 5) : null })],
      [1, () => ({ op: 'report', ...at, id: shift && chance(0.5) ? shift.id : int(1, 6) })],
    ];
    let left = r.rnd() * kinds.reduce((sum, [w]) => sum + w, 0);
    return kinds.find(([w]) => (left -= w) < 0)![1]();
  };
}

const seen = new Map<string, number>();

/** Тот же вечер на Rust. Ждём, не занимая Node.js: пока один вечер повторяется, другой уже играется */
function replay(db: string, steps: Step[]): Promise<string[]> {
  return new Promise((done, fail) => {
    const child = execFile(exe, [db], { encoding: 'utf8', maxBuffer: 1 << 28 }, (err, out) => (err ? fail(err) : done(out.trim().split('\n'))));
    child.stdin!.end(steps.map((s) => JSON.stringify(s)).join('\n'));
  });
}

describe('вечера', { concurrency: 3 }, () => {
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
          // Редкое — нарочно, а не по везению: каждый такой отказ случается в каждом вечере
          const act = (min: number, op: string, more: Record<string, unknown> = {}) => go({ op, now: (clock.t += min * MIN), operator: '', ...more });
          const login = (min: number, pin: string, more = {}) => act(min, 'login', { pcId: 1, login: 'rare', pin, accept: true, online: true, answers: true, meanwhile: [], ...more });
          const rules = (more: Record<string, unknown>) => act(0, 'guestRules', { rules: { minTopup: 0, confirmTopup: 0, expireDays: 0, loginIdleSec: 0, monitorOffMin: 0, rulesText: '', ...more } });
          const card = (name: string, login: string, phone: string, referrer = '') => act(0, 'addGuest', { guest: { name, phone, login, pin: login === 'rare' || login === 'zero' ? '1234' : '', referrer } });
          await card('Редкий', 'rare', '');
          await act(0, 'topUp', { id: 1, payment: { cash: 3000 }, note: '', confirmed: false });
          // Пять неверных ПИН подряд: верный не пускает ещё пять минут
          for (let i = 0; i < 5; i++) await login(0, '0000');
          await login(4, '1234');
          await login(1, '1234');
          await act(1, 'logout', { pcId: 1 });
          // Аккаунт без дела больше срока, правила клуба, минимум пополнения, компьютер промолчал
          await rules({ expireDays: 1 });
          await login(1450, '1234');
          await act(0, 'renewGuest', { id: 1 });
          await rules({ minTopup: 1000, rulesText: 'Не курить' });
          await act(0, 'topUp', { id: 1, payment: { cash: 500 }, note: '', confirmed: false });
          await login(1, '1234', { accept: false });
          await login(1, '1234', { answers: false });
          await rules({});
          const seat = { pcId: 1, guestName: '', online: true, answers: true, meanwhile: [] };
          await act(0, 'start', { ...seat, guestId: 1, purchase: { mode: 'time', minutes: 60 }, payment: { balance: 12_000 } });
          await act(0, 'start', { ...seat, guestId: 1, purchase: null, payment: {} });
          await act(5, 'stop', { id: n.hall.snapshot()[0].session!.id, payment: { cash: 1 }, refundTo: null });
          // Долг: занял 30 000, сыграл час, время вышло — остаток гасит долг. С денег, которыми гасится долг, бонуса нет
          await act(0, 'previewStop', { id: n.hall.snapshot()[0].session!.id });
          await act(0, 'stop', { id: n.hall.snapshot()[0].session!.id, payment: { cash: 1000 }, refundTo: null });
          await act(0, 'editGuest', { id: 1, edit: { creditLimit: 30_000 } });
          await act(0, 'lend', { id: 1, amount: null });
          await act(0, 'start', { ...seat, guestId: 1, purchase: { mode: 'time', minutes: 60 }, payment: { balance: 12_000 } });
          await act(61, 'tick');
          await act(0, 'bonusTiers', { tiers: [{ from: 10_000, percent: 10 }] });
          await act(0, 'topUp', { id: 1, payment: { cash: 50_000 }, note: '', confirmed: false });
          // Скидка — ровно со ступени, до которой дотратил; ещё одна — на сум дальше
          const spent = n.hall.spentBy(1);
          await act(0, 'discountRules', { rules: { tiers: [{ from: spent, percent: 7 }, { from: spent + 1, percent: 50 }], packages: true, since: null } });
          await act(0, 'quote', { zone: 'VIP', guestId: 1, purchase: { mode: 'time', minutes: 90 } });
          await act(0, 'guestCard', { id: 1 });
          await act(0, 'payOut', { id: 1, amount: 777, method: 'card', note: '' });
          // Брони: чужого не посадить и не пересадить; компьютер занят другим — гость не виноват; закрытый аккаунт и бар
          const pack = (id: number, name: string, stock: number) => ({ id, name, price: 5000, category: '', trackStock: true, stock });
          const book = (from: number, len: number, more = {}) => act(0, 'book', { booking: { pcIds: [2], from: clock.t + from * MIN, to: clock.t + (from + len) * MIN, guestId: null, guestName: 'Бек', phone: '', note: '', ...more } });
          const hour = { purchase: { mode: 'time', minutes: 30 }, payment: { cash: 6000 } };
          await act(0, 'discountRules', { rules: { tiers: [], packages: false, since: null } });
          await act(0, 'addPc', { name: 'ПК 2', zone: 'VIP' });
          await act(0, 'addPc', { name: 'ПК 3', zone: 'VIP' });
          await login(0, '1234', { pcId: 3 });
          await login(0, '1234', { pcId: 1 });
          await act(1, 'logout', { pcId: 3 });
          await card('Пустой', 'zero', '');
          await login(0, '1234', { login: 'zero' });
          await book(20, 60);
          await book(30, 60, { pcIds: [3, 2] });
          await book(20, 60, { pcIds: [], zone: 'VIP', count: 5 });
          await book(100, 60, { pcIds: undefined, zone: 'VIP', count: 2 });
          await act(0, 'start', { ...seat, pcId: 2, ...hour });
          await login(0, '1234', { pcId: 2 });
          await act(0, 'start', { ...seat, ...hour });
          const [moving] = n.hall.snapshot().filter((p) => p.session);
          await act(0, 'move', { id: moving.session!.id, to: 2, online: true, ignoreBooking: false });
          await act(0, 'move', { id: moving.session!.id, to: 2, online: true, ignoreBooking: true });
          await act(29, 'adjust', { id: moving.session!.id, minutes: 20, reason: 'проверка' });
          for (const min of [10, 11, 5, 9, 1]) await act(min, 'tick');
          await act(0, 'removePc', { id: 2 });
          await act(0, 'catalog', { list: [pack(1, 'Кола', 3), pack(2, 'Вода', 0)] });
          await act(0, 'sell', { sale: { items: [{ productId: 1, qty: 2 }], payment: { cash: 10_000 }, sessionId: moving.session!.id } });
          await act(0, 'sell', { sale: { items: [{ productId: 1, qty: 2 }], payment: { cash: 10_000 } } });
          await act(0, 'sell', { sale: { items: [{ productId: 1, qty: 1 }], payment: { balance: 5000 }, guestId: 1 } });
          await act(0, 'editGuest', { id: 1, edit: { active: false } });
          await act(0, 'catalog', { list: [pack(1, 'Кола', 20)] });
          await act(0, 'sell', { sale: { items: [{ productId: 1, qty: 1 }], payment: { balance: 5000 }, guestId: 1 } });
          await act(0, 'start', { ...seat, pcId: 3, guestId: 1, purchase: null, payment: {}, ignoreBooking: true });
          await act(0, 'topUp', { id: 1, payment: { cash: 5000 }, note: '', confirmed: true });
          await act(0, 'editGuest', { id: 1, edit: { active: true } });
          await act(0, 'importPcs', { text: 'ПК 30;VIP;AA-BB-CC-DD-EE-01\nПК 31', dryRun: false });
          await act(0, 'importPcs', { text: '', dryRun: false });
          await act(0, 'sell', { sale: { items: [{ productId: 1, qty: 8 }], payment: { balance: 40_000 }, guestId: 1 } });
          await act(0, 'sell', { sale: { items: [{ productId: 1, qty: 1 }], payment: { cash: 1 } } });
          await act(0, 'report', { id: 1 });
          // Сотрудники: свой администратор — последний, даже если есть сайтовый; подбор пароля
          const person = { login: 'own', name: 'Свой', password: 'secret', role: 'admin' };
          const boss = { userId: 1, login: 'boss', name: 'С сайта', role: 'admin', version: '1' };
          await act(0, 'staff');
          await act(0, 'addStaff', { staff: person });
          await act(0, 'addStaff', { staff: person });
          await act(0, 'saveSiteStaff', { user: boss, password: 'secret' });
          await act(0, 'saveSiteStaff', { user: { ...boss, login: 'own' }, password: 'secret' });
          await act(0, 'editStaff', { id: 1, edit: { active: false } });
          await act(0, 'editStaff', { id: 2, edit: { name: 'Нет' } });
          for (let i = 0; i < 5; i++) await act(0, 'enter', { login: 'own', password: 'мимо' });
          await act(0, 'enter', { login: 'own', password: 'secret' });
          await act(1, 'enter', { login: 'own', password: 'secret' });
          await act(0, 'siteStaff', { list: [{ ...boss, version: '2' }] });
          await act(0, 'loginKind', { login: 'boss' });
          await act(0, 'siteStaff', { list: [] });
          // Экран компьютера: вызов, звук, список игр, ПИН выхода, запуск только из списка, общий код
        await act(0, 'saveGame', { id: null, game: { name: 'CS2', category: 'Шутеры', kind: 'steam', launch: '730', args: '', zones: [] } });
        await act(0, 'saveGame', { id: null, game: { name: 'CS2 ещё раз', category: '', kind: 'steam', launch: '730', args: '', zones: [] } });
        await act(0, 'saveGame', { id: null, game: { name: 'VIP-игра', category: '', kind: 'exe', launch: 'C:\\vip.exe', args: '-w', zones: ['VIP'] } });
        await act(0, 'exitPin', { pin: '123456' });
        await act(0, 'apps', { rules: { allowOnly: true, allowedApps: ['C:\\Tools\\'] } });
        await act(0, 'call', { id: 2 });
        await act(0, 'answerCall', { id: 2 });
        await act(0, 'tick');
        await act(1, 'tick');
        await act(0, 'start', { ...seat, pcId: 3, purchase: null, payment: {} });
        await act(0, 'mute', { id: 3, on: true });
        await act(7, 'call', { id: 3 });
        await act(0, 'spentNow');
        await act(0, 'enroll', { zone: 'VIP' });
        await act(0, 'claim', { kind: 'hall', id: 0, machine: 'NEW-1 · Admin', version: '1' });
        await act(0, 'claim', { kind: 'hall', id: 0, machine: 'NEW-1 · Admin', version: '1' });
        // Связь: погас свет у всех; выключили на ночь; касса сама не работала; обновилась программа
          for (const pc of [1, 2, 3]) await act(0, 'linkLost', { id: pc, at: clock.t + pc * 1000, power: false });
          await act(0, 'drops');
          for (const pc of [1, 2, 3]) await act(1, 'linkBack', { id: pc });
          await act(5, 'linkLost', { id: 1, at: clock.t, power: false });
          await act(5, 'newCode', { id: 1 });
        await act(0, 'claim', { kind: 'own', id: 1, machine: 'DESK-1', version: '2.0' });
        await act(40, 'hello', { id: 1, machine: 'DESK-1', version: '2.1' });
          await act(5, 'linkLost', { id: 1, at: clock.t, power: false });
          await act(40, 'linkBack', { id: 1 });
          await act(3, 'started', { restored: false });
          await act(0, 'linkHistory', { days: 7 });
          await act(0, 'drops');
          // Конец номера — у двоих; давнего гостя на знакомого не записать; прайс с ошибкой
          await card('Один', 'one', '+998901234567');
          await card('Другой', 'two', '+998931234567');
          await card('Третий', '', '', '1234567');
          await act(0, 'editGuest', { id: 1, edit: { referrer: 'one' } });
          await act(0, 'sitePrices', { tariffs: [{ zone: '', hourlyRate: -1, bands: [] }], packages: [] });
        }
        while (steps.length < STEPS) await go(next(n));
        n.close();

        const lines = await replay(rust, steps);
        assert.equal(lines.length, steps.length);
        lines.forEach((line, i) => {
          const got = same(JSON.parse(line)) as Reply;
          const about = `SEED=${SEED}, вечер ${evening + 1}, часть ${part + 1}, шаг ${i}: ${JSON.stringify(steps[i])}`;
          // Поломка базы у каждого описана своими словами
          sameTrouble(want[i], got);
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
});

test('ключ входа сотрудника подходит на обоих серверах', async () => {
  const db = join(root, 'staff.db');
  const now = Date.UTC(2026, 11, 1, 12);
  const rust = (...steps: Array<Record<string, unknown>>) =>
    execFileSync(exe, [db], { input: steps.map((s) => JSON.stringify({ now, operator: '', ...s })).join('\n'), encoding: 'utf8' }).trim().split('\n').map((l) => JSON.parse(l).ok);
  const [, fromRust] = rust({ op: 'addStaff', staff: { login: 'own', name: 'Свой', password: 'secret', role: 'admin' } }, { op: 'enter', login: 'own', password: 'secret' });
  const n = new Node(db);
  n.now = now;
  assert.equal(n.staff.byToken(fromRust.token)?.name, 'Свой');
  const fromNode = n.staff.login('own', 'secret').token;
  n.staff.logout(fromRust.token);
  n.close();
  const HOUR = 60 * MIN;
  const seen = rust({ op: 'who', token: fromNode }, { op: 'who', token: fromRust.token }, { op: 'who', token: fromNode, now: now + 16 * HOUR }, { op: 'leave', token: fromNode }, { op: 'who', token: fromNode });
  assert.deepEqual(seen.map((s) => s?.name ?? null), ['Свой', null, null, null, null]);
});

test('вечера были настоящими: случилось и удачное, и каждый отказ', () => {
  const must = [
    'start: ок', 'start: PC_BUSY', 'start: PC_OFFLINE', 'start: PC_NO_ANSWER', 'start: NO_SHIFT', 'start: NO_TARIFF', 'start: PAYMENT_MISMATCH', 'start: NOT_ON_SALE', 'start: WRONG_ZONE', 'extend: ок', 'extend: UNLIMITED',
    'start: GUEST_BUSY', 'start: GUEST_OFF', 'start: NO_BALANCE', 'login: ок', 'login: BAD_LOGIN', 'login: LOCKED', 'login: GUEST_BUSY', 'login: NO_BALANCE', 'login: RULES_REQUIRED', 'login: EXPIRED', 'login: PC_NO_ANSWER', 'logout: ок', 'logout: NOT_ACTIVE',
    'start: RESERVED', 'login: RESERVED', 'move: RESERVED', 'book: ок', 'book: BOOKED', 'book: NO_PCS', 'book: VALIDATION', 'cancelBooking: ок', 'removePc: PC_BOOKED', 'sell: ок', 'sell: OUT_OF_STOCK', 'sell: NO_BALANCE', 'sell: GUEST_OFF', 'sell: PAYMENT_MISMATCH', 'sell: NO_SHIFT',
    'claim: ок', 'hello: ок', 'importPcs: ок', 'importPcs: VALIDATION', 'mute: ок', 'mute: NO_SESSION', 'hardware: ок', 'checkHardware: ок', 'hardwareList: ок', 'saveGame: ок', 'saveGame: DUPLICATE', 'saveGame: VALIDATION', 'apps: ок',
    'addStaff: ок', 'addStaff: DUPLICATE', 'editStaff: LAST_ADMIN', 'editStaff: CLOUD_STAFF', 'enter: ок', 'enter: BAD_CREDENTIALS', 'enter: LOCKED', 'saveSiteStaff: ок', 'saveSiteStaff: DUPLICATE', 'pauseOffline: ок', 'report: ок',
    'addGuest: ок', 'addGuest: DUPLICATE', 'addGuest: AMBIGUOUS', 'editGuest: ок', 'editGuest: NOT_NEW_GUEST', 'topUp: ок', 'topUp: GUEST_OFF', 'topUp: TOPUP_MIN', 'topUp: CONFIRM_LARGE', 'payOut: ок', 'payOut: NO_BALANCE', 'lend: ок', 'lend: CREDIT_LIMIT', 'updateOnline: ок', 'importGuests: ок',
    'pause: ок', 'resume: ок', 'move: ок', 'move: WRONG_ZONE', 'adjust: ок', 'adjust: VALIDATION', 'stop: ок', 'stop: PAYMENT_MISMATCH', 'stop: NO_SHIFT', 'stop: NOT_ACTIVE', 'closeShift: ок', 'collect: ок', 'collect: NOT_ENOUGH_CASH', 'sitePrices: ок', 'sitePrices: VALIDATION',
  ];
  console.log([...seen].sort().map(([k, n]) => `${k} ${n}`).join(' · '));
  if (EVENINGS >= 6) assert.deepEqual(must.filter((k) => !seen.has(k)), []);
});
