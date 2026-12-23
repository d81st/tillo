import { existsSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { z, ZodError } from 'zod';
import type { AgentHub } from './agents.js';
import type { Cloud } from './cloud.js';
import type { Backups } from './backup.js';
import { Hall, HallError } from './hall.js';
import type { Staff, StaffView } from './staff.js';

/**
 * Адреса кассы: экран администратора (браузер или окно приложения) работает через них.
 * Сервер слушает локальную сеть — в ней сидят и гости, — поэтому всё, кроме входа и первой настройки,
 * требует ключа сотрудника, а первая настройка принимается только с самого компьютера кассы.
 */

type Access = 'public' | 'local' | 'staff' | 'admin';

interface Ctx {
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  staff: StaffView;
  token: string;
  ip: string;
}

type Handler = (c: Ctx) => unknown | Promise<unknown>;

interface Route {
  method: string;
  re: RegExp;
  keys: string[];
  access: Access;
  handler: Handler;
}

/** Каким ответом отвечать на код ошибки зала; остальное — 400 */
const STATUS: Record<string, number> = {
  AUTH: 401,
  BAD_CREDENTIALS: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  PC_NOT_FOUND: 404,
  PC_BUSY: 409,
  PC_SERVICE: 409,
  PC_OFFLINE: 409,
  PC_NO_ANSWER: 409,
  NO_SHIFT: 409,
  NO_BALANCE: 409,
  GUEST_BUSY: 409,
  GUEST_OFF: 409,
  SHIFT_OPEN: 409,
  NOT_ACTIVE: 409,
  DUPLICATE: 409,
  LAST_ADMIN: 409,
  SETUP_DONE: 409,
  LOCKED: 429,
  RATE_LIMIT: 429,
  CLOUD_DOWN: 503,
  NO_CLOUD: 409,
  ONLINE_OFF: 409,
  PRICES_FROM_SITE: 409,
};

/** Откуда берётся экран кассы: имя файла внутри экрана («assets/index.js») → содержимое, нет такого — null */
export type UiSource = (name: string) => Buffer | null;

/** Экран кассы из каталога; адрес не может вывести за его пределы */
export function dirSource(dir: string): UiSource {
  const root = normalize(dir);
  return (name) => {
    const path = normalize(join(root, name));
    if (!path.startsWith(root + sep) || !existsSync(path) || !statSync(path).isFile()) return null;
    return readFileSync(path);
  };
}

/** Путь из адреса без ведущей косой; «..», пустое имя и нулевые байты — нельзя */
function decodePath(pathname: string): string {
  let p: string;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return '';
  }
  p = p.replace(/^\/+/, '');
  return p.includes('\0') || p.split(/[\\/]/).includes('..') ? '' : p;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

const id = z.coerce.number().int().positive();
const money = z.number().int().min(0).max(1_000_000_000);
const payment = z.object({ cash: money.optional(), card: money.optional(), other: money.optional(), balance: money.optional() }).optional();
const purchase = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('time'), minutes: z.number().int().min(1).max(4320) }),
  z.object({ mode: z.literal('amount'), amount: z.number().int().min(1).max(1_000_000_000) }),
  z.object({ mode: z.literal('package'), packageId: z.number().int().positive() }),
]);
const ALL_RIGHTS = { revenue: true, payout: true, free: true, fine: true, credit: true, collect: true };
const minuteOfDay = z.number().int().min(0).max(1440);
const band = z.object({ from: minuteOfDay, to: minuteOfDay, hourlyRate: money, days: z.array(z.number().int().min(0).max(6)).max(7).optional() });
const text = (max: number) => z.string().trim().max(max);

const S = {
  setup: z.object({ clubName: text(60).min(1), login: text(30), name: text(60), password: z.string().min(6).max(200) }),
  login: z.object({ login: text(60), password: z.string().min(1).max(200) }),
  club: z.object({ clubName: text(60).min(1) }),
  pc: z.object({ name: text(40).min(1), zone: text(30).default(''), mac: text(40).optional() }),
  pcImport: z.object({ text: z.string().max(40_000), dryRun: z.boolean().default(false) }),
  service: z.object({ on: z.boolean() }),
  message: z.object({ text: text(300).min(1) }),
  power: z.object({ action: z.enum(['reboot', 'shutdown']) }),
  tariff: z.object({ zone: text(30).default(''), hourlyRate: money, bands: z.array(band).max(8).default([]) }),
  pkg: z.object({
    name: text(60).min(1),
    zone: text(30).default(''),
    minutes: z.number().int().min(1).max(4320).nullable(),
    untilMinute: minuteOfDay.nullable(),
    price: money,
    saleFrom: minuteOfDay.nullable().default(null),
    saleTo: minuteOfDay.nullable().default(null),
  }),
  quote: z.object({ pcId: id.optional(), sessionId: id.optional(), guestId: id.optional(), purchase }),
  start: z.object({ pcId: id, guestName: text(80).default(''), guestId: id.optional(), purchase: purchase.optional(), payment, bookingId: id.optional(), ignoreBooking: z.boolean().optional() }),
  extend: z.object({ purchase, payment }),
  move: z.object({ toPcId: id, ignoreBooking: z.boolean().optional() }),
  stop: z.object({ payment, refundTo: z.enum(['cash', 'card', 'other', 'balance']).optional() }),
  guestNew: z.object({ name: text(80).min(1), phone: text(30).default(''), login: text(20).nullable().default(null), pin: z.string().max(8).default(''), referrer: text(30).optional() }),
  // pin: строка — новый ПИН, null — убрать, не задан — не менять
  guestEdit: z.object({ name: text(80).min(1).optional(), phone: text(30).optional(), login: text(20).nullable().optional(), pin: z.string().max(8).nullable().optional(), active: z.boolean().optional(), referrer: text(30).optional(), creditLimit: z.number().int().min(0).max(100_000_000).optional() }),
  topup: z.object({ payment: z.object({ cash: money.optional(), card: money.optional() }), note: text(200).default(''), confirmed: z.boolean().default(false) }),
  guestRules: z
    .object({
      minTopup: z.number().int().min(0).max(10_000_000),
      confirmTopup: z.number().int().min(0).max(100_000_000),
      expireDays: z.number().int().min(0).max(3650),
      loginIdleSec: z.number().int().min(0).max(3600),
      monitorOffMin: z.number().int().min(0).max(720),
      rulesText: z.string().max(4000),
    })
    .partial(),
  discounts: z.object({ tiers: z.array(z.object({ from: z.number().int().min(1).max(1_000_000_000), percent: z.number().int().min(1).max(50) })).max(8), packages: z.boolean(), since: z.number().int().min(0).nullable() }).partial(),
  referral: z.object({ inviterBonus: z.number().int().min(0).max(10_000_000), friendBonus: z.number().int().min(0).max(10_000_000), minTopup: z.number().int().min(0).max(10_000_000) }).partial(),
  booking: z.object({
    pcIds: z.array(id).min(1).max(40).optional(),
    zone: text(30).optional(),
    count: z.number().int().min(1).max(40).optional(),
    from: z.number().int(),
    to: z.number().int(),
    guestId: id.optional(),
    guestName: text(80).min(1),
    phone: text(30).default(''),
    note: text(200).default(''),
  }),
  bookingRules: z.object({ holdBeforeMin: z.number().int().min(0).max(240), noShowMin: z.number().int().min(0).max(240) }).partial(),
  enroll: z.object({ zone: z.string().max(40).default('') }),
  rollout: z.object({ version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}(\.\d{1,4})?$/).nullable(), auto: z.boolean().default(false) }),
  rights: z.object({ revenue: z.boolean(), payout: z.boolean(), free: z.boolean(), fine: z.boolean(), credit: z.boolean(), collect: z.boolean() }).partial(),
  credit: z.object({ amount: z.number().int().min(1).max(100_000_000).optional() }),
  adjust: z.object({ minutes: z.number().int().min(-240).max(240), reason: text(200) }),
  payout: z.object({ amount: z.number().int().min(1).max(1_000_000_000), method: z.enum(['cash', 'card']), note: text(200).default('') }),
  shiftOpen: z.object({ cashStart: money }),
  barSale: z.object({
    items: z.array(z.object({ productId: id, qty: z.number().int().min(1).max(99) })).max(50),
    payment: z.object({ cash: money.optional(), card: money.optional(), other: money.optional(), balance: money.optional() }),
    sessionId: id.optional(),
    guestId: id.optional(),
  }),
  shiftCollect: z.object({ amount: z.number().int().min(1).max(1_000_000_000), note: text(200).default('') }),
  shiftClose: z.object({ cashCounted: money, note: text(300).default('') }),
  staffNew: z.object({ login: text(30), name: text(60), password: z.string().min(6).max(200), role: z.enum(['admin', 'operator']) }),
  staffEdit: z.object({ name: text(60).optional(), role: z.enum(['admin', 'operator']).optional(), active: z.boolean().optional(), password: z.string().min(6).max(200).optional() }),
};

const isLocal = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

/**
 * Программа «Касса Tillo» (окно Tauri): экран вшит в неё и ходит к серверу зала на этом компьютере с одной из этих меток
 * (Origin; на Windows — http://tauri.localhost, на macOS и Linux — tauri://localhost). Сайт в браузере такую метку
 * поставить не может, поэтому запросы с неё разрешаем, а чужим сайтам — нет. Ту же метку имеет любая программа на Tauri
 * на этом компьютере — без ключа входа сотрудника (он хранится только в окне кассы) она видит лишь вход и первую настройку
 */
export const APP_ORIGINS: ReadonlySet<string> = new Set(['http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost']);

export interface HallServerOptions {
  hall: Hall;
  hub: AgentHub;
  staff: Staff;
  /** Связь с сайтом Tillo; нет — касса работает сама по себе (так в живом зале для показа) */
  cloud?: Cloud;
  /** Каталог собранного экрана кассы; нет — сервер отдаёт только адреса /api */
  uiDir?: string;
  /** Экран кассы из памяти (касса одним файлом): имя файла → его содержимое или null. Важнее uiDir */
  ui?: UiSource;
  /** Копии базы кассы; нет — раздел копий выключен */
  backups?: Backups;
  /** Перезапустить кассу (чтобы поставить копию базы); нет — администратор перезапускает сам */
  restart?: () => void;
  /** Режим показа (show.ts): экран входа предлагает войти одной кнопкой, в шапке — «Показ». У настоящей кассы нет */
  demo?: { logins: Array<{ title: string; login: string; password: string }> };
}

export function createHallServer(o: HallServerOptions): Server {
  const { hall, hub, staff, cloud } = o;
  const routes: Route[] = [];
  const route = (method: string, path: string, access: Access, handler: Handler) => {
    const keys: string[] = [];
    const re = new RegExp(`^${path.replace(/:([a-z]+)/gi, (_m, k: string) => (keys.push(k), '(\\d+)'))}$`);
    routes.push({ method, re, keys, access, handler });
  };
  const pcId = (c: Ctx) => Number(c.params.id);

  /**
   * Файл выпуска для компьютера зала: по его ключу (тому же, которым он входит в связь), только проверенный выпуск и только тот,
   * который касса сейчас раздаёт. Файл отдаётся потоком с длиной — компьютер сверяет размер, SHA-256 и подпись сам.
   */
  const pcUpdate = (req: IncomingMessage, res: ServerResponse, url: URL): void => {
    const fail = (status: number, message: string) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: message }));
    };
    const key = String(req.headers['x-pc-key'] ?? '');
    if (req.method !== 'GET' || key.length < 20 || !hall.pcByKey(key)) return fail(401, 'Нет доступа');
    const version = decodePath(url.pathname.slice('/api/pc-update/'.length));
    const ro = hall.rollout;
    const r = ro && ro.version === version ? hall.updates?.get(version) : null;
    if (!r) return fail(404, 'Такой выпуск не раздаётся');
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(r.size) });
    const stream = hall.updates!.stream(r.path);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  };

  /** Логотип клуба для экрана компьютера — тоже по его ключу. В адресе отпечаток: сменили логотип — это другой адрес */
  const pcLogo = (req: IncomingMessage, res: ServerResponse, url: URL): void => {
    const fail = (status: number, message: string) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: message }));
    };
    const key = String(req.headers['x-pc-key'] ?? '');
    if (req.method !== 'GET' || key.length < 20 || !hall.pcByKey(key)) return fail(401, 'Нет доступа');
    const bytes = hall.brandLogo(decodePath(url.pathname.slice('/api/pc-logo/'.length)));
    if (!bytes) return fail(404, 'Такого логотипа нет');
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length) }).end(bytes);
  };

  /* ---------- Вход и первая настройка ---------- */

  route('GET', '/api/status', 'public', () => ({ setup: staff.isEmpty(), club: hall.clubName, ...(o.demo ? { demo: o.demo } : {}) }));

  // Первый администратор кассы: только пока сотрудников нет и только с самого компьютера кассы —
  // иначе гость с игрового ПК мог бы успеть назначить администратором себя
  route('POST', '/api/setup', 'local', (c) => {
    if (!staff.isEmpty()) throw new HallError('SETUP_DONE', 'Касса уже настроена');
    const b = S.setup.parse(c.body);
    hall.setClubName(b.clubName);
    staff.create({ login: b.login, name: b.name, password: b.password, role: 'admin' });
    return staff.login(b.login, b.password);
  });

  const failures = new Map<string, { n: number; until: number }>();
  /**
   * Вход логином Tillo: свой сотрудник кассы проверяется здесь; иначе — на сайте (касса запоминает вход).
   * Сайт недоступен — сотрудник с сайта входит по сохранённому входу.
   */
  const cloudLogin = async (login: string, password: string): Promise<void> => {
    if (!cloud?.linked || staff.kindOf(login) === 'local') return;
    try {
      await cloud.staffLogin(login, password);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'NETWORK' || code === 'APP_REVOKED') {
        if (staff.kindOf(login) === 'cloud' && !staff.canLoginOffline(login)) {
          throw new HallError('NEED_ONLINE', 'Нет связи с сайтом: этот логин Tillo ещё не входил в кассу или сменил пароль — войдите, когда появится интернет');
        }
        return;
      }
      if (code === 'NOT_HALL_STAFF' || code === 'LOCKED' || code === 'RATE_LIMIT') throw new HallError(code, (err as Error).message);
      if (code === 'BAD_CREDENTIALS' && staff.kindOf(login) === 'none') throw new HallError('BAD_CREDENTIALS', 'Неверный логин или пароль');
      if (code !== 'BAD_CREDENTIALS') throw new HallError('CLOUD_ERROR', (err as Error).message);
      // Неверный пароль: сохранённый вход не проверяем — сайт уже сказал «нет»
      throw new HallError('BAD_CREDENTIALS', 'Неверный логин или пароль');
    }
  };
  route('POST', '/api/login', 'public', async (c) => {
    const b = S.login.parse(c.body);
    const now = Date.now();
    const f = failures.get(c.ip);
    if (f && f.until > now && f.n >= 20) throw new HallError('RATE_LIMIT', 'Слишком много попыток входа — подождите несколько минут');
    try {
      await cloudLogin(b.login, b.password);
      const out = staff.login(b.login, b.password);
      failures.delete(c.ip);
      return out;
    } catch (err) {
      if (err instanceof HallError && err.code === 'BAD_CREDENTIALS') {
        failures.set(c.ip, { n: f && f.until > now ? f.n + 1 : 1, until: now + 5 * 60_000 });
      }
      throw err;
    }
  });

  route('POST', '/api/logout', 'staff', (c) => {
    staff.logout(c.token);
    return { ok: true };
  });
  route('GET', '/api/me', 'staff', (c) => ({ ...c.staff, rights: c.staff.role === 'admin' ? ALL_RIGHTS : hall.operatorRights }));
  // Лицензия кассы: состояние и что делать
  route('GET', '/api/license', 'staff', () => ({ ...hall.license.status(), error: cloud?.licenseError ?? null }));
  // Обновление программы ПК без выезда: выпуски из папки updates, раздача всем компьютерам (или откат на прошлую версию)
  route('GET', '/api/updates', 'admin', () => ({
    enabled: hall.updates?.enabled ?? false,
    dir: hall.updates?.dir ?? null,
    releases: (hall.updates?.list() ?? []).map(({ path: _p, ...r }) => r),
    rollout: hall.rollout,
    pcs: hall.snapshot().map((p) => ({ id: p.id, name: p.name, online: p.online, version: hall.pcVersion(p.id), update: hub.reported(p.id)?.update ?? null })),
  }));
  route('PUT', '/api/updates/rollout', 'admin', (c) => {
    const b = S.rollout.parse(c.body);
    hall.setRollout(b.version, b.auto, c.staff.name);
    return { ok: true };
  });
  // Один код на весь зал: компьютеры, введя его, сами заводятся в кассе (для установки на много ПК подряд)
  route('GET', '/api/enroll', 'admin', () => ({ enrollment: hall.enrollment }));
  route('POST', '/api/enroll', 'admin', (c) => ({ enrollment: hall.startEnrollment(S.enroll.parse(c.body).zone, c.staff.name) }));
  route('DELETE', '/api/enroll', 'admin', (c) => {
    hall.stopEnrollment(c.staff.name);
    return { ok: true };
  });
  route('GET', '/api/rights', 'staff', () => hall.operatorRights);
  route('GET', '/api/referral', 'staff', () => hall.referralRules);
  route('PUT', '/api/referral', 'admin', (c) => hall.setReferralRules(S.referral.parse(c.body), c.staff.name));
  route('GET', '/api/discounts', 'staff', () => hall.discountRules);
  route('PUT', '/api/discounts', 'admin', (c) => hall.setDiscountRules(S.discounts.parse(c.body), c.staff.name));
  route('PUT', '/api/rights', 'admin', (c) => hall.setOperatorRights(S.rights.parse(c.body), c.staff.name));

  /* ---------- Зал ---------- */

  route('GET', '/api/hall', 'staff', (c) => ({
    now: hall.now(),
    tzOffsetMin: hall.tzOffsetMin,
    club: hall.clubName,
    shift: hall.shiftFor(c.staff.role, hall.currentShift()),
    // Лицензия: кассиру и администратору — баннер, если она заканчивается или закончилась
    license: { ...hall.license.status(), error: cloud?.licenseError ?? null },
    // Что можно этому сотруднику (владелец меняет права — экран узнаёт при ближайшем обновлении)
    rights: c.staff.role === 'admin' ? ALL_RIGHTS : hall.operatorRights,
    // Что компьютер показывает на самом деле: расходится с желаемым — касса подсвечивает
    pcs: hall.snapshot().map((p) => ({ ...p, reported: hub.reported(p.id) })),
    tariffs: hall.listTariffs(),
    packages: hall.listPackages(),
    bonusTiers: hall.bonusTiers(),
    // Цены ведёт владелец на сайте — экран не даёт их править
    pricesFromSite: hall.pricesFromSite,
    // Снимки экрана компьютеров включены — в панели ПК есть кнопка «Экран»
    screenshots: hall.screenshotsAllowed,
    // Коротко о связи с сайтом — для значка в шапке; подробности — в /api/cloud
    cloud: cloud ? cloudBrief() : null,
    demo: !!o.demo,
  }));

  route('POST', '/api/pcs/import', 'admin', (c) => {
    const b = S.pcImport.parse(c.body);
    return hall.importPcs(b.text, { dryRun: b.dryRun, operator: c.staff.name });
  });
  route('POST', '/api/pcs', 'admin', (c) => hall.addPc(S.pc.parse(c.body), c.staff.name));
  route('PUT', '/api/pcs/:id', 'admin', (c) => {
    hall.renamePc(pcId(c), S.pc.parse(c.body), c.staff.name);
    return { ok: true };
  });
  // Включить компьютер по сети (нужен MAC в карточке ПК)
  // Бронь компьютеров: календарь, новая бронь (компьютеры или зона с числом), снять бронь, правила
  route('GET', '/api/bookings', 'staff', (c) => {
    const now = hall.now();
    const from = Number(c.query.get('from') ?? now - 12 * 3_600_000);
    const to = Number(c.query.get('to') ?? now + 36 * 3_600_000);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to - from > 8 * 86_400_000) throw new HallError('VALIDATION', 'Период брони — не больше недели');
    return { bookings: hall.bookings.list(from, to), rules: hall.bookingRules };
  });
  route('POST', '/api/bookings', 'staff', (c) => hall.createBooking({ ...S.booking.parse(c.body), operator: c.staff.name }));
  route('POST', '/api/bookings/:id/cancel', 'staff', (c) => hall.cancelBooking(pcId(c), c.staff.name));
  route('PUT', '/api/booking-rules', 'admin', (c) => hall.setBookingRules(S.bookingRules.parse(c.body), c.staff.name));
  route('POST', '/api/pcs/:id/call/ack', 'staff', (c) => {
    hall.ackCall(pcId(c), c.staff.name);
    return { ok: true };
  });
  route('GET', '/api/hardware', 'staff', () => hall.hardware.list());
  route('POST', '/api/pcs/:id/hardware/check', 'admin', (c) => {
    hall.checkHardware(pcId(c), c.staff.name);
    return { ok: true };
  });
  route('POST', '/api/pcs/:id/wake', 'staff', (c) => hall.wakePc(pcId(c), c.staff.name));
  route('POST', '/api/pcs/:id/code', 'admin', (c) => hall.newPairCode(pcId(c)));
  route('DELETE', '/api/pcs/:id', 'admin', (c) => {
    hall.removePc(pcId(c), c.staff.name);
    return { ok: true };
  });
  route('POST', '/api/pcs/:id/service', 'staff', (c) => {
    hall.setService(pcId(c), S.service.parse(c.body).on, c.staff.name);
    return { ok: true };
  });
  route('POST', '/api/pcs/:id/message', 'staff', async (c) => ({ delivered: await hub.sendMessage(pcId(c), S.message.parse(c.body).text) }));
  route('POST', '/api/pcs/:id/power', 'staff', async (c) => ({ delivered: await hub.power(pcId(c), S.power.parse(c.body).action) }));
  // Звук: выключить до конца сессии / включить; громкость — один раз, дальше гость меняет сам
  route('POST', '/api/pcs/:id/sound', 'staff', (c) => {
    hall.setMuted(pcId(c), z.object({ muted: z.boolean() }).parse(c.body).muted, c.staff.name);
    return { ok: true };
  });
  route('POST', '/api/pcs/:id/volume', 'staff', async (c) => ({ delivered: await hub.volume(pcId(c), z.object({ level: z.number().int().min(0).max(100) }).parse(c.body).level) }));
  // Снимок экрана — если включено в настройках; кто смотрел, остаётся в журнале
  route('POST', '/api/pcs/:id/screenshot', 'staff', async (c) => {
    const id = pcId(c);
    const shot = await hub.screenshot(id);
    hall.noteScreenshot(id, c.staff.name);
    return shot;
  });

  /* ---------- Тарифы и пакеты ---------- */

  route('PUT', '/api/tariffs', 'admin', (c) => {
    hall.assertLocalPrices();
    hall.setTariff(S.tariff.parse(c.body), c.staff.name);
    return hall.listTariffs();
  });
  route('POST', '/api/tariffs/remove', 'admin', (c) => {
    hall.assertLocalPrices();
    hall.removeTariff(z.object({ zone: text(30).min(1) }).parse(c.body).zone, c.staff.name);
    return hall.listTariffs();
  });
  route('POST', '/api/packages', 'admin', (c) => {
    hall.assertLocalPrices();
    return { id: hall.savePackage(S.pkg.parse(c.body), c.staff.name) };
  });
  route('PUT', '/api/packages/:id', 'admin', (c) => {
    hall.assertLocalPrices();
    return { id: hall.savePackage({ ...S.pkg.parse(c.body), id: pcId(c) }, c.staff.name) };
  });
  route('DELETE', '/api/packages/:id', 'admin', (c) => {
    hall.assertLocalPrices();
    hall.removePackage(pcId(c), c.staff.name);
    return { ok: true };
  });

  /* ---------- Сессии ---------- */

  // Сколько минут и денег в покупке: для нового гостя — с этой минуты, для продления — с конца купленного
  route('POST', '/api/quote', 'staff', (c) => {
    const b = S.quote.parse(c.body);
    if (b.sessionId) return hall.quoteExtend(b.sessionId, b.purchase);
    if (!b.pcId) throw new HallError('VALIDATION', 'Укажите компьютер');
    return hall.quote(hall.zoneOf(b.pcId), b.purchase, undefined, b.guestId);
  });
  route('POST', '/api/sessions', 'staff', (c) => hall.startSession({ ...S.start.parse(c.body), operator: c.staff.name }));
  // Бесплатное время и штраф в минутах — по праву, с причиной в журнал
  route('POST', '/api/sessions/:id/adjust', 'staff', (c) => {
    const b = S.adjust.parse(c.body);
    if (!hall.can(c.staff.role, b.minutes > 0 ? 'free' : 'fine')) throw new HallError('FORBIDDEN', b.minutes > 0 ? 'Дарить бесплатное время может администратор' : 'Штрафовать может администратор');
    return hall.adjustSession(pcId(c), { ...b, operator: c.staff.name });
  });
  route('GET', '/api/sessions', 'staff', (c) => hall.closedSessions(100, c.query.get('shift') === 'current' ? (hall.currentShift()?.id ?? -1) : undefined));
  route('GET', '/api/sessions/:id/stop', 'staff', (c) => hall.previewStop(pcId(c)));
  route('POST', '/api/sessions/:id/extend', 'staff', (c) => hall.extendSession(pcId(c), { ...S.extend.parse(c.body), operator: c.staff.name }));
  // Отключение света: компьютеры с идущим временем, которых нет на связи, — и пауза им всем с момента, как пропали
  route('GET', '/api/sessions/offline', 'staff', () => hall.offlineSessions());
  route('POST', '/api/sessions/pause-offline', 'staff', (c) => hall.pauseOffline({ ids: z.object({ ids: z.array(id).max(500).optional() }).parse(c.body ?? {}).ids, operator: c.staff.name }));
  route('POST', '/api/sessions/:id/pause', 'staff', (c) => hall.pauseSession(pcId(c), c.staff.name));
  route('POST', '/api/sessions/:id/resume', 'staff', (c) => hall.resumeSession(pcId(c), c.staff.name));
  route('POST', '/api/sessions/:id/move', 'staff', (c) => {
    const b = S.move.parse(c.body);
    return hall.moveSession(pcId(c), b.toPcId, c.staff.name, b.ignoreBooking);
  });
  route('POST', '/api/sessions/:id/stop', 'staff', (c) => hall.stopSession(pcId(c), { ...S.stop.parse(c.body ?? {}), operator: c.staff.name }));

  /* ---------- Бар ---------- */

  route('GET', '/api/bar', 'staff', () => ({ products: hall.bar.products(), sales: hall.bar.recent(30) }));
  route('POST', '/api/bar/sales', 'staff', (c) => hall.bar.sell({ ...S.barSale.parse(c.body), operator: c.staff.name }));

  /* ---------- Гости с балансом ---------- */

  // Правила бонуса за пополнение — деньги клуба, меняет только администратор
  route('PUT', '/api/bonus', 'admin', (c) => {
    const tiers = hall.setBonusTiers(z.object({ tiers: z.array(z.object({ from: z.number().int().min(1).max(1_000_000_000), percent: z.number().int().min(1).max(100) })).max(5) }).parse(c.body).tiers, c.staff.name);
    return { tiers };
  });
  route('GET', '/api/guests', 'staff', (c) => ({ guests: hall.guestList(c.query.get('q') ?? '', 100), total: hall.can(c.staff.role, 'revenue') ? hall.guests.totalBalance() : null }));
  route('POST', '/api/guests', 'staff', (c) => hall.addGuest(S.guestNew.parse(c.body), c.staff.name));
  route('GET', '/api/guests/:id', 'staff', (c) => hall.guestCard(pcId(c)));
  route('PUT', '/api/guests/:id', 'staff', (c) => {
    const b = S.guestEdit.parse(c.body);
    // Лимит долга — это доверие клуба: назначает только администратор
    if (b.creditLimit !== undefined && c.staff.role !== 'admin') throw new HallError('FORBIDDEN', 'Лимит долга назначает администратор');
    return hall.editGuest(pcId(c), b, c.staff.name);
  });
  route('POST', '/api/guests/:id/topup', 'staff', (c) => {
    const b = S.topup.parse(c.body);
    return hall.topUpGuest(pcId(c), { payment: b.payment, note: b.note, operator: c.staff.name, confirmed: b.confirmed });
  });
  // Онлайн-пополнение: QR для гостя (Click, Payme через сайт) и ожидание оплаты
  route('POST', '/api/guests/:id/online-topup', 'staff', (c) => {
    const amount = z.object({ amount: z.number().int().min(1000).max(10_000_000) }).parse(c.body).amount;
    hall.assertTopupAmount(amount);
    return needCloud().createOnlineTopup(pcId(c), amount, c.staff.name);
  });
  // Правила гостей: минимальное пополнение, подтверждение крупной суммы, срок аккаунта, автовыход, гашение монитора, правила клуба
  route('GET', '/api/guest-rules', 'staff', () => hall.guestRules);
  route('PUT', '/api/guest-rules', 'admin', (c) => hall.setGuestRules(S.guestRules.parse(c.body), c.staff.name));
  route('POST', '/api/guests/:id/renew', 'staff', (c) => {
    const g = hall.guests.renew(pcId(c));
    hall.note('guest.renew', c.staff.name, { guest: g.name });
    return g;
  });
  route('GET', '/api/online-topups/:id', 'staff', (c) => needCloud().checkOnlineTopup(pcId(c)));
  // Дать гостю в долг (постоплата): по праву, в пределах лимита, который назначил администратор
  route('POST', '/api/guests/:id/credit', 'staff', (c) => {
    if (!hall.can(c.staff.role, 'credit')) throw new HallError('FORBIDDEN', 'Давать в долг может администратор');
    return hall.lendToGuest(pcId(c), { amount: S.credit.parse(c.body).amount, operator: c.staff.name });
  });
  route('POST', '/api/guests/:id/payout', 'staff', (c) => {
    if (!hall.can(c.staff.role, 'payout')) throw new HallError('FORBIDDEN', 'Выдавать остаток баланса деньгами может администратор');
    return hall.payOutGuest(pcId(c), { ...S.payout.parse(c.body), operator: c.staff.name });
  });

  /* ---------- Смена ---------- */

  route('GET', '/api/shifts', 'staff', (c) => hall.lastShifts(10).map((v) => hall.shiftFor(c.staff.role, v)));
  // X-отчёт (смена открыта) и Z-отчёт (сдана) для печати — в них вся выручка, поэтому по тому же праву
  route('GET', '/api/shifts/:id/report', 'staff', (c) => {
    if (!hall.can(c.staff.role, 'revenue')) throw new HallError('FORBIDDEN', 'Отчёт смены с выручкой может снять администратор');
    return hall.shiftReport(pcId(c), c.staff.name);
  });
  route('POST', '/api/shift/open', 'staff', (c) => hall.shiftFor(c.staff.role, hall.openShift({ cashStart: S.shiftOpen.parse(c.body).cashStart, operator: c.staff.name })));
  // Инкассация: администратор — всегда, кассир — по праву
  route('POST', '/api/shift/collect', 'staff', (c) => {
    if (!hall.can(c.staff.role, 'collect')) throw new HallError('FORBIDDEN', 'Забирать наличные из кассы может администратор');
    const hideMoney = !hall.can(c.staff.role, 'revenue');
    return hall.shiftFor(c.staff.role, hall.collectCash({ ...S.shiftCollect.parse(c.body), operator: c.staff.name, hideMoney }));
  });
  route('POST', '/api/shift/close', 'staff', (c) => hall.shiftFor(c.staff.role, hall.closeShift({ ...S.shiftClose.parse(c.body), operator: c.staff.name })));

  /* ---------- Настройки ---------- */

  /* ---------- ПИН выхода из программы на ПК ---------- */

  route('GET', '/api/exit-pin', 'admin', () => ({ set: hall.exitPin !== null }));
  route('PUT', '/api/exit-pin', 'admin', (c) => {
    hall.setExitPin(z.object({ pin: z.string().max(8).nullable() }).parse(c.body).pin, c.staff.name);
    return { set: hall.exitPin !== null };
  });

  /* ---------- Список игр на экране компьютеров ---------- */

  const gameInput = z.object({
    name: z.string().max(80),
    category: z.string().max(40).optional(),
    kind: z.enum(['steam', 'epic', 'exe']),
    launch: z.string().max(260),
    args: z.string().max(260).optional(),
    zones: z.array(z.string().max(40)).max(50).optional(),
  });
  // Список и что сообщили компьютеры: на скольких установлена каждая игра, что найдено, но ещё не в списке
  route('GET', '/api/games', 'admin', () => {
    const games = hall.games.list();
    const reports = hall.snapshot().map((p) => hub.gamesOf(p.id)).filter((r) => r !== null && r !== undefined);
    const key = (kind: string, launch: string) => `${kind}:${launch.toLowerCase()}`;
    const known = new Set(games.map((g) => key(g.kind, g.launch)));
    const found = new Map<string, { kind: string; launch: string; name: string; args: string; pcs: number }>();
    for (const r of reports) {
      for (const f of r.found) {
        const k = key(f.kind, f.launch);
        if (known.has(k)) continue;
        const cur = found.get(k);
        if (cur) cur.pcs++;
        else found.set(k, { ...f, pcs: 1 });
      }
    }
    return {
      games: games.map((g) => ({ ...g, installedOn: reports.filter((r) => r.installed.includes(g.id)).length })),
      reported: reports.length,
      found: [...found.values()].sort((a, b) => b.pcs - a.pcs || a.name.localeCompare(b.name)),
    };
  });
  route('POST', '/api/games', 'admin', (c) => hall.addGame(gameInput.parse(c.body), c.staff.name));
  // Какие игры запускают: за 7 или 30 дней клуба, по дням
  route('GET', '/api/games/stats', 'admin', (c) => hall.games.stats(c.query.get('days') === '30' ? 30 : 7, hall.now(), hall.tzOffsetMin));
  route('PUT', '/api/games/:id', 'admin', (c) => hall.updateGame(Number(c.params.id), gameInput.parse(c.body), c.staff.name));
  route('POST', '/api/games/:id/remove', 'admin', (c) => {
    hall.removeGame(Number(c.params.id), c.staff.name);
    return { ok: true };
  });

  /* ---------- Запуск только из списка ---------- */

  // Что закрыли компьютеры (на связи): по программе — на скольких ПК, сколько раз, когда последний; разрешённые не показываем
  const appsView = () => {
    const ctl = hall.appsControl;
    const allowed = (path: string) => ctl.allowedApps.some((a) => path.toLowerCase() === a.toLowerCase() || path.toLowerCase().startsWith(`${a.toLowerCase()}\\`));
    const map = new Map<string, { name: string; path: string; pcs: number; count: number; at: number }>();
    for (const p of hall.snapshot()) {
      for (const b of hub.blockedOn(p.id)) {
        if (allowed(b.path)) continue;
        const k = b.path.toLowerCase();
        const cur = map.get(k);
        if (cur) {
          cur.pcs++;
          cur.count += b.count;
          cur.at = Math.max(cur.at, b.at);
        } else map.set(k, { name: b.name, path: b.path, pcs: 1, count: b.count, at: b.at });
      }
    }
    return { ...ctl, blocked: [...map.values()].sort((a, b) => b.at - a.at) };
  };
  route('GET', '/api/apps-control', 'admin', appsView);
  route('PUT', '/api/apps-control', 'admin', (c) => {
    hall.setAppsControl(z.object({ allowOnly: z.boolean().optional(), allowedApps: z.array(z.string().max(260)).max(200).optional() }).parse(c.body), c.staff.name);
    return appsView();
  });

  /* ---------- Снимки экрана компьютеров ---------- */

  route('GET', '/api/screenshots', 'admin', () => ({ enabled: hall.screenshotsAllowed }));
  route('PUT', '/api/screenshots', 'admin', (c) => {
    hall.setScreenshotsAllowed(z.object({ enabled: z.boolean() }).parse(c.body).enabled, c.staff.name);
    return { enabled: hall.screenshotsAllowed };
  });

  /* ---------- Очистка после гостя ---------- */

  const cleanupView = () => ({ accounts: hall.cleanupAccounts, apps: hall.cleanupApps });
  route('GET', '/api/cleanup', 'admin', cleanupView);
  route('PUT', '/api/cleanup', 'admin', (c) => {
    const b = z.object({ accounts: z.boolean().optional(), apps: z.boolean().optional() }).parse(c.body);
    if (b.accounts !== undefined) hall.setCleanupAccounts(b.accounts, c.staff.name);
    if (b.apps !== undefined) hall.setCleanupApps(b.apps, c.staff.name);
    return cleanupView();
  });

  /* ---------- Копии базы ---------- */

  const needBackups = (): Backups => {
    if (!o.backups) throw new HallError('NO_BACKUPS', 'В этой кассе копии базы выключены');
    return o.backups;
  };
  const backupsView = () => {
    const b = needBackups();
    return { dir: b.dir, items: b.list(), pending: b.pendingRestore(), canRestart: !!o.restart };
  };
  route('GET', '/api/backups', 'admin', () => backupsView());
  route('POST', '/api/backups', 'admin', (c) => {
    const made = needBackups().make('manual');
    hall.note('backup.make', c.staff.name, { name: made.name });
    return backupsView();
  });
  route('POST', '/api/backups/restore', 'admin', (c) => {
    const b = needBackups().requestRestore(z.object({ name: z.string().max(80) }).parse(c.body).name);
    hall.note('backup.restore', c.staff.name, { name: b.name });
    // Ответ уходит экрану, потом касса закрывается и (если стоит службой) запускается уже с копией
    if (o.restart) setTimeout(o.restart, 500);
    return { ...backupsView(), restarting: !!o.restart };
  });
  route('POST', '/api/backups/restore/cancel', 'admin', () => {
    needBackups().cancelRestore();
    return backupsView();
  });

  route('PUT', '/api/club', 'admin', (c) => {
    hall.setClubName(S.club.parse(c.body).clubName);
    return { club: hall.clubName };
  });
  // Сеть зала: по каким адресам кассу видят компьютеры (их вводят в программе на ПК вместе с кодом),
  // какой адаптер у самой кассы (по Wi-Fi хуже) и разрешён ли компьютерам Wi-Fi (по умолчанию нет)
  const networkView = () => {
    const port = (server.address() as AddressInfo | null)?.port ?? 0;
    const adapters = cashierAddresses();
    return { port, addresses: adapters.map((a) => `${a.address}:${port}`), adapters, wifiAllowed: hall.wifiAllowed, certFingerprint: hall.tlsFingerprint };
  };
  route('GET', '/api/network', 'admin', networkView);
  route('PUT', '/api/network', 'admin', (c) => {
    hall.setWifiAllowed(z.object({ wifiAllowed: z.boolean() }).parse(c.body).wifiAllowed, c.staff.name);
    return networkView();
  });
  route('GET', '/api/staff', 'admin', () => staff.list());
  route('POST', '/api/staff', 'admin', (c) => staff.create(S.staffNew.parse(c.body), c.staff.name));
  route('PUT', '/api/staff/:id', 'admin', (c) => staff.update(pcId(c), S.staffEdit.parse(c.body), c.staff.name));
  route('GET', '/api/journal', 'staff', (c) => hall.journalFor(c.staff.role, 200));
  route('GET', '/api/links', 'staff', (c) => hall.links.history(z.coerce.number().int().min(1).max(180).catch(7).parse(c.query.get('days') ?? 7)));

  /* ---------- Связь с сайтом ---------- */

  const cloudBrief = () => {
    const s = cloud!.status();
    return { linked: s.linked, revoked: s.revoked, pending: s.pending, rejected: s.rejected, lastOkAt: s.lastOkAt, lastError: s.lastError, clockSkewMs: s.clockSkewMs, online: s.online };
  };
  const needCloud = (): Cloud => {
    if (!cloud) throw new HallError('NO_CLOUD', 'В этой кассе связь с сайтом выключена');
    return cloud;
  };
  // Что сайт не принял: сессии и движения по балансу гостей — одним списком
  const rejected = () => [
    ...hall.rejectedUploads().map((r) => ({ key: `s${r.id}`, title: r.pcName, at: r.endedAt, amount: r.charge, error: r.error })),
    ...hall.guests.rejectedUploads().map((r) => ({ key: `g${r.id}`, title: `${r.kind === 'topup' ? 'Пополнение' : 'Выдача остатка'} · ${r.guestName}`, at: r.at, amount: r.amount, error: r.error })),
    ...hall.rejectedShifts().map((r) => ({ key: `z${r.id}`, title: `Смена · ${r.closedBy}`, at: r.closedAt, amount: r.cash, error: r.error })),
    ...hall.bar.recent(200).filter((b) => b.syncError).map((b) => ({ key: `b${b.id}`, title: `Бар · ${b.items.map((i) => i.name).join(', ')}`.slice(0, 80), at: b.at, amount: b.total, error: b.syncError ?? '' })),
  ];
  route('GET', '/api/cloud', 'staff', () => (cloud ? { enabled: true, ...cloud.status(), rejectedItems: rejected() } : { enabled: false }));
  // После переустановки кассы: гости и балансы, как их помнит сайт
  route('POST', '/api/cloud/guests', 'admin', async () => ({ added: await needCloud().restoreGuests() }));
  route('POST', '/api/cloud/pair', 'admin', (c) => needCloud().pair(z.object({ code: z.string().regex(/^\d{6}$/) }).parse(c.body).code));
  route('POST', '/api/cloud/unlink', 'admin', () => {
    needCloud().unlink();
    return { ok: true };
  });
  route('POST', '/api/cloud/sync', 'staff', () => needCloud().sync(true));
  // Причину отказа устранили (например, поправили часы) — отклонённые сессии снова встают в очередь
  route('POST', '/api/cloud/retry', 'admin', () => {
    hall.retryRejected();
    hall.guests.retryRejected();
    hall.bar.retryRejected();
    return needCloud().sync(true);
  });

  /* ---------- Обработка запроса ---------- */

  const json = (res: ServerResponse, status: number, data: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(data));
  };

  /** Список компьютеров — до 40 000 знаков, а кириллица занимает по два байта */
  const BODY_MAX = 256 * 1024;
  const readBody = (req: IncomingMessage): Promise<unknown> =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (ch: Buffer) => {
        size += ch.length;
        if (size > BODY_MAX) {
          reject(new HallError('VALIDATION', 'Слишком большой запрос'));
          req.destroy();
          return;
        }
        chunks.push(ch);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve(undefined);
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
        } catch {
          reject(new HallError('VALIDATION', 'Запрос не разобрать'));
        }
      });
      req.on('error', reject);
    });

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const ip = req.socket.remoteAddress ?? '';
    try {
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(url.pathname);
        if (!m) continue;
        const header = req.headers.authorization ?? '';
        const token = header.startsWith('Bearer ') ? header.slice(7) : '';
        const who = staff.byToken(token);
        // Имя в запросе — тоже своё: сайт, чей адрес подменили на 127.0.0.1, назовёт себя
        if (r.access === 'local' && !(isLocal(ip) && /^(localhost|127\.0\.0\.1|\[::1\]|tauri\.localhost)(:\d+)?$/.test(req.headers.host ?? ''))) throw new HallError('FORBIDDEN', 'Первая настройка — только с компьютера кассы');
        if ((r.access === 'staff' || r.access === 'admin') && !who) throw new HallError('AUTH', 'Войдите в кассу');
        if (r.access === 'admin' && who?.role !== 'admin') throw new HallError('FORBIDDEN', 'Это может только администратор кассы');
        const body = req.method === 'GET' ? undefined : await readBody(req);
        const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
        const out = await r.handler({ params, query: url.searchParams, body, staff: who as StaffView, token, ip });
        json(res, 200, out ?? { ok: true });
        return;
      }
      json(res, 404, { error: 'Нет такого адреса', code: 'NOT_FOUND' });
    } catch (err) {
      if (err instanceof HallError) json(res, STATUS[err.code] ?? 400, { error: err.message, code: err.code });
      else if (err instanceof ZodError) json(res, 400, { error: 'Неверные данные', code: 'VALIDATION', field: String(err.issues[0]?.path?.[0] ?? '') });
      else {
        console.error('[hall]', err);
        json(res, 500, { error: 'Ошибка сервера зала', code: 'INTERNAL' });
      }
    }
  }

  // Экран кассы: из каталога или (в одном файле TilloKassa.exe) из самого файла; большие файлы отдаём сжатыми — по Wi-Fi быстрее
  const ui = o.ui ?? (o.uiDir ? dirSource(o.uiDir) : null);
  const gz = new Map<string, Buffer>();

  function file(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    if (!ui) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Экран кассы не собран');
      return;
    }
    let name = decodePath(pathname);
    let data = name ? ui(name) : null;
    if (!data) {
      name = 'index.html';
      data = ui(name);
    }
    if (!data) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Экран кассы не собран');
      return;
    }
    const html = name.endsWith('index.html');
    const headers: Record<string, string | number> = {
      'Content-Type': MIME[extname(name)] ?? 'application/octet-stream',
      'Cache-Control': html ? 'no-cache' : 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:",
      Vary: 'Accept-Encoding',
    };
    let body = data;
    if (data.length > 2048 && /\.(js|css|html|svg|json)$/.test(name) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
      let packed = gz.get(name);
      if (!packed) {
        packed = gzipSync(data);
        gz.set(name, packed);
      }
      body = packed;
      headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers).end(body);
  }

  const server = createServer((req, res) => {
    // Адрес присылает кто угодно из сети зала: неразборчивый — отказ, а не падение кассы
    const url = URL.parse(req.url ?? '/', 'http://hall');
    if (!url) {
      res.writeHead(400).end();
      return;
    }
    const origin = req.headers.origin;
    if (origin && APP_ORIGINS.has(origin) && url.pathname.startsWith('/api/')) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.setHeader('Access-Control-Max-Age', '600');
        // Защита Chromium от запросов в локальную сеть спрашивает отдельно — программа ходит только на этот же компьютер
        if (req.headers['access-control-request-private-network'] === 'true') res.setHeader('Access-Control-Allow-Private-Network', 'true');
        res.writeHead(204).end();
        return;
      }
    }
    // Чужой сайт, открытый в браузере на компьютере кассы, — не экран кассы, хоть запрос и пришёл с этого компьютера
    if (origin && !APP_ORIGINS.has(origin) && URL.parse(origin)?.host !== req.headers.host && url.pathname.startsWith('/api/')) {
      json(res, 403, { error: 'Запрос с чужого сайта', code: 'FORBIDDEN' });
      return;
    }
    if (url.pathname.startsWith('/api/pc-update/')) pcUpdate(req, res, url);
    else if (url.pathname.startsWith('/api/pc-logo/')) pcLogo(req, res, url);
    else if (url.pathname.startsWith('/api/')) void api(req, res, url);
    else if (req.method === 'GET') file(req, res, url.pathname);
    else res.writeHead(405).end();
  });
  hub.attachTo(server);
  return server;
}

/**
 * Адреса компьютера кассы в локальной сети (IPv4, без внутренних). Wi-Fi или кабель — по имени адаптера:
 * в Windows «Wi-Fi» / «Беспроводная сеть», в Linux wlan…; точнее Node не скажет
 */
export function cashierAddresses(list = networkInterfaces()): { name: string; address: string; wifi: boolean }[] {
  const out: { name: string; address: string; wifi: boolean }[] = [];
  for (const [name, addrs] of Object.entries(list)) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      out.push({ name, address: a.address, wifi: /wi-?fi|wlan|wireless|беспровод/i.test(name) });
    }
  }
  return out;
}
