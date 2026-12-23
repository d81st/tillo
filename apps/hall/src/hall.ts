import { createHash, pbkdf2Sync, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { normalizeMac, parsePcList, type PcImportLine } from './pcimport.js';
import { sendMagic } from './wol.js';
import { License } from './license.js';
import { Updates, type ReleaseView } from './updates.js';
import { LICENSE_PUBLIC_KEY } from './keys.js';
import { Bookings, DEFAULT_BOOKING_RULES, type BookingRules, type BookingView } from './bookings.js';
import { ROUND_TO, chargeFor, roundUp, daysLabel, normalizeDays, minutesForAmount, packageMinutes, packageOnSale, playedMinutes, priceForMinutes, type Band, type Package, type Segment, type Tariff } from './billing.js';
import type { Db, Row } from './db.js';
import { HallError, guard } from './errors.js';
import { Guests, type GuestOpView, type GuestView } from './guests.js';
import { Bar } from './bar.js';
import { Games, type GameInput } from './games.js';
import { createIdentity, fingerprint, identityValid, type TlsIdentity } from './cert.js';
import { Links } from './links.js';
import { HardwareLog } from './hardware.js';
import type { Hardware, PcState } from './protocol.js';
import { shiftReport, type ShiftReport } from './report.js';

/**
 * Зал: компьютеры, тарифы и сессии. Здесь решается всё про время и деньги; связь с компьютерами
 * (PcLink) и экран кассы — снаружи. Правило: время считается запущенным, только когда компьютер подтвердил,
 * что снял блокировку, — до этого деньги не приняты.
 */

export { HallError };

/** Связь с компьютерами зала. Настоящая — по локальной сети (AgentHub), в проверках — подставная */
export interface PcLink {
  isOnline(pcId: number): boolean;
  /** Прислать компьютеру желаемое состояние; true — компьютер подтвердил */
  push(pcId: number, state: PcState): Promise<boolean>;
  /** Разорвать соединение: ключ отозван или компьютер убран */
  drop(pcId: number): void;
  /** С какого момента компьютера нет на связи (последний сигнал от него); null — неизвестно или на связи */
  lostAt?(pcId: number): number | null;
  /** Через что компьютер на связи: кабель, Wi-Fi; null — не на связи или старая версия программы */
  netOf?(pcId: number): 'cable' | 'wifi' | 'other' | null;
  /** Касса не приняла компьютер, потому что он по Wi-Fi, — с прошлого удачного подключения */
  wifiRefused?(pcId: number): boolean;
}

const NO_LINK: PcLink = { isOnline: () => false, push: async () => false, drop: () => {} };

export interface Payment {
  cash?: number;
  card?: number;
  other?: number;
  /** С баланса гостя — только у гостя с аккаунтом. Через кассу эти деньги не идут: они приняты при пополнении */
  balance?: number;
}
type Method = 'cash' | 'card' | 'other';
/** Из чего складывается оплата сессии: деньги через кассу и баланс гостя */
type Part = Method | 'balance';
const METHODS: Method[] = ['cash', 'card', 'other'];
const PARTS: Part[] = ['cash', 'card', 'other', 'balance'];
const sumOf = (p: Payment | undefined) => (p?.cash ?? 0) + (p?.card ?? 0) + (p?.other ?? 0) + (p?.balance ?? 0);
/** Сколько из оплаты проходит через кассу смены */
const drawerOf = (p: Payment | undefined) => (p?.cash ?? 0) + (p?.card ?? 0) + (p?.other ?? 0);

export type SessionMode = 'unlimited' | 'time' | 'amount' | 'package';

/** Что покупает гость: время, сумму или пакет */
export interface Purchase {
  mode: Exclude<SessionMode, 'unlimited'>;
  minutes?: number;
  amount?: number;
  packageId?: number;
}

export interface SessionView {
  id: number;
  extId: string;
  pcId: number;
  pcName: string;
  zone: string;
  guestName: string;
  /** Гость с аккаунтом; null — разовый гость */
  guestId: number | null;
  mode: SessionMode;
  status: 'starting' | 'active' | 'paused' | 'done' | 'cancelled';
  startedAt: number;
  endsAt: number | null;
  pausedAt: number | null;
  endedAt: number | null;
  plannedMinutes: number | null;
  /** Сыграно минут на сейчас (начатая минута считается) */
  playedMinutes: number;
  /** Сколько осталось, мс; null — без лимита */
  remainingMs: number | null;
  paid: number;
  charge: number | null;
  refund: number;
  cash: number;
  card: number;
  other: number;
  /** Часть оплаты, списанная с баланса гостя */
  balance: number;
  /** Гость сел сам, своим логином: касса сообщает об этом звуком */
  self: boolean;
}

/** Реферальная программа в один уровень: друг называет, кто его привёл; на первое пополнение друга оба получают бонус */
export interface ReferralRules {
  /** Бонус пригласившему, сум; 0 — не платим */
  inviterBonus: number;
  /** Бонус другу, сум; 0 — не платим */
  friendBonus: number;
  /** Бонусы платятся, когда друг впервые пополнит баланс не меньше этой суммы (наличными, картой или онлайн) */
  minTopup: number;
}

export const DEFAULT_REFERRAL_RULES: ReferralRules = { inviterBonus: 0, friendBonus: 0, minTopup: 0 };

/** Скидки гостям по накопленным тратам: от суммы from — percent процентов от цены времени */
export interface DiscountRules {
  tiers: BonusTier[];
  /** Скидка действует и на пакеты (иначе — только на время по тарифу и «по сумме») */
  packages: boolean;
  /** Траты считаются с этой даты (мс); null — за всё время. Пересчёт — новая дата */
  since: number | null;
}

export const DEFAULT_DISCOUNT_RULES: DiscountRules = { tiers: [], packages: false, since: null };

/** Права кассира (роль operator); администратор может всё. Настраивает владелец: Настройки → «Клуб» → «Права кассира» */
export interface OperatorRights {
  /** Видит выручку смены, сводки и общую сумму на балансах гостей; без права при сдаче смены пересчитывает наличные «вслепую» */
  revenue: boolean;
  /** Выдаёт гостю остаток баланса деньгами */
  payout: boolean;
  /** Дарит гостю бесплатное время (бесплатная минута) — с записью в журнал и причиной */
  free: boolean;
  /** Штрафует: убирает минуты у идущей сессии — с записью в журнал и причиной */
  fine: boolean;
  /** Даёт гостю в долг (постоплата) в пределах его лимита */
  credit: boolean;
  /** Забирает наличные из кассы посреди смены (инкассация) — с записью в журнал */
  collect: boolean;
}

export const DEFAULT_OPERATOR_RIGHTS: OperatorRights = { revenue: false, payout: true, free: false, fine: false, credit: false, collect: false };

/** Правила гостей и экрана входа — Hall.guestRules */
export interface GuestRules {
  /** Минимальная сумма пополнения на кассе и онлайн; 0 — без минимума */
  minTopup: number;
  /** С этой суммы кассир подтверждает пополнение отдельно; 0 — не спрашивать */
  confirmTopup: number;
  /** Через сколько дней без активности аккаунт закрывается для входа; 0 — без срока */
  expireDays: number;
  /** Экран входа на ПК очищается, если гость ничего не делает столько секунд; 0 — не очищать */
  loginIdleSec: number;
  /** Свободный ПК гасит монитор после столько минут простоя; 0 — не гасит */
  monitorOffMin: number;
  /** Правила клуба: показываются гостю при первом входе (и после смены текста) с кнопкой «Согласен». Пусто — не показываются */
  rulesText: string;
}

/** Логотип не больше 400 КБ, PNG или JPEG (их читает Windows), и это тот самый файл: отпечаток — начало его SHA-256 */
const LOGO_MAX = 400_000;
function isLogo(l: { hash: string; data: string }): boolean {
  if (l.data.length > (LOGO_MAX * 4) / 3 + 4) return false;
  const bytes = Buffer.from(l.data, 'base64');
  const picture = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) || bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  return picture && createHash('sha256').update(bytes).digest('hex').slice(0, 16) === l.hash;
}

export const DEFAULT_GUEST_RULES: GuestRules = { minTopup: 0, confirmTopup: 0, expireDays: 0, loginIdleSec: 60, monitorOffMin: 0, rulesText: '' };

export interface PcView {
  id: number;
  extId: string;
  name: string;
  zone: string;
  /** Сетевой адрес платы («AA:BB:CC:DD:EE:FF») — для включения по сети; пусто — не указан */
  mac: string;
  /** Гость позвал администратора и тот ещё не ответил (мс, когда позвали) */
  callAt: number | null;
  /** Бронь, которая сейчас держит свободный компьютер (за holdBeforeMin минут до начала и до конца ожидания гостя) */
  reservation: BookingView | null;
  /** Ближайшая бронь компьютера: кассиру — «не продавайте дольше, чем до …» */
  nextBooking: BookingView | null;
  /** Программа на ПК подключена кодом */
  paired: boolean;
  online: boolean;
  service: boolean;
  status: 'free' | 'busy' | 'paused' | 'service' | 'offline';
  session: SessionView | null;
  /** Через что на связи: кабель, Wi-Fi; null — не на связи или старая версия программы */
  net: 'cable' | 'wifi' | 'other' | null;
  /** Обрывов связи за сегодня */
  drops: number;
  /** Не принят: подключается по Wi-Fi, а Wi-Fi в кассе выключен */
  wifiRefused: boolean;
  /** Звук выключен из кассы до конца сессии */
  muted: boolean;
  /** Железо сменилось, администратор ещё не проверил */
  hardwareChanged: boolean;
}

interface PcRow extends Row {
  id: number;
  ext_id: string;
  name: string;
  zone: string;
  key_hash: string | null;
  service: number;
  mac: string;
  call_at: number | null;
  call_ack_at: number | null;
  version: string;
}

interface SessionRow extends Row {
  id: number;
  ext_id: string;
  pc_id: number;
  pc_name: string;
  zone: string;
  guest_name: string;
  mode: SessionMode;
  status: SessionView['status'];
  tariff: string;
  started_at: number;
  ends_at: number | null;
  paused_at: number | null;
  ended_at: number | null;
  planned_minutes: number | null;
  paid: number;
  charge: number | null;
  refund: number;
  cash: number;
  card: number;
  other: number;
  guest_id: number | null;
  balance: number;
  /** Сколько из оплаченного с баланса было бонусом */
  bonus: number;
  balance_after: number | null;
  operator: string;
}

/** Завершённая сессия в том виде, в каком её принимает сайт (POST /api/club-app/sessions) */
export interface UploadSession {
  extId: string;
  pcExtId: string;
  pcName: string;
  startedAt: string;
  endedAt: string;
  minutes: number;
  amount: number;
  cash: number;
  card: number;
  other: number;
  customerName: string;
  operator: string;
  tariff: string;
  /** Часть сессии, оплаченная с баланса гостя, сам гость и его баланс после сессии */
  balance: number;
  guestExtId?: string;
  balanceAfter?: number;
  customerPhone?: string;
}

/** Заявка на онлайн-пополнение баланса: QR для гостя и её состояние */
export interface OnlineTopupView {
  /** Номер заявки на сайте */
  id: number;
  guestId: number;
  guestName: string;
  amount: number;
  payUrl: string;
  /** pending — ждёт оплату, paid — оплачено, expired / cancelled / failed — не будет */
  status: string;
  test: boolean;
  expiresAt: number | null;
  createdAt: number;
  /** Деньги зачислены на баланс гостя */
  applied: boolean;
  balance: number;
}

/** Ступень бонуса: пополнил от from сум — percent процентов сверху */
export interface BonusTier {
  from: number;
  percent: number;
}

/** Бонус за пополнение по ступеням: самая высокая подходящая; округление вниз до 100 сум */
export function bonusOf(tiers: BonusTier[], amount: number): number {
  const tier = [...tiers].sort((a, b) => b.from - a.from).find((t) => amount >= t.from);
  return tier ? Math.floor((amount * tier.percent) / (100 * ROUND_TO)) * ROUND_TO : 0;
}

/**
 * Гость забирает деньги с баланса — бонус, подаренный за пополнение, сгорает в той же доле (решение владельца 22.12): забрал
 * всё — сгорел весь. Иначе пополнить, забрать обратно и оставить бонус себе можно было бы по кругу. Доля — вверх, чтобы
 * выдача мелкими частями её не обходила
 */
export function burnedBonus(bonus: number, amount: number, cashable: number): number {
  return cashable > 0 ? Math.min(bonus, Math.ceil((bonus * amount) / cashable)) : 0;
}

type CashOut = {
  at: number;
  amount: number;
  note: string;
  operator: string;
};

export interface ShiftView {
  id: number;
  status: 'open' | 'closed';
  openedAt: number;
  openedBy: string;
  cashStart: number;
  closedAt: number | null;
  closedBy: string | null;
  cashCounted: number | null;
  note: string;
  /** Деньги смены по способам: продажи времени, возвраты и итог */
  cash: { sales: number; refunds: number; net: number };
  card: { sales: number; refunds: number; net: number };
  other: { sales: number; refunds: number; net: number };
  /** Сколько наличных должно быть в кассе: начало смены плюс наличные продажи минус возвраты */
  /** Забрали из кассы за смену (инкассация): всего и по одной */
  collected: number;
  collections: CashOut[];
  cashExpected: number;
  /** Расхождение при сдаче: пересчитано минус должно быть. null — смена ещё открыта */
  discrepancy: number | null;
  sessionsStarted: number;
  /** Баланс гостей за смену: принято на баланс, выдано остатков и время, оплаченное с баланса */
  topups: number;
  payouts: number;
  fromBalance: number;
  /** Начислено бонусов за пополнения — это не деньги, а подаренное время */
  bonuses: number;
  /** Бар за смену: чеков и сумма (деньги бара уже входят в способы оплаты выше) */
  bar: { count: number; total: number };
  /** Выручка скрыта от этого сотрудника (нет права «видеть выручку»): суммы выше — нули */
  moneyHidden?: boolean;
}

/** Сданная смена для сайта */
export interface ShiftUpload {
  extId: string;
  openedAt: string;
  closedAt: string;
  openedBy: string;
  closedBy: string;
  cashStart: number;
  /** Забрали из кассы посреди смены: наличные на начало + приход − забрали = должно быть */
  collected: number;
  cashExpected: number;
  cashCounted: number;
  discrepancy: number;
  cashNet: number;
  cardNet: number;
  otherNet: number;
  refunds: number;
  sessions: number;
  topups: number;
  payouts: number;
  fromBalance: number;
  bonuses: number;
  note: string;
}

const MINUTE = 60_000;
const CODE_MINUTES = 10;
const MAX_MINUTES = 3 * 1440;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

export interface HallOptions {
  /** Часы зала; в проверках подставляются свои */
  now?: () => number;
  /** Смещение часов клуба от UTC в минутах (Ташкент: +300) */
  tzOffsetMin?: number;
  /** Разбудить компьютер по сети (магический пакет); в проверках подставляется свой */
  wake?: (mac: string) => Promise<unknown>;
  /** Открытый ключ проверки лицензии (PEM); по умолчанию зашитый в кассу. Пусто — проверка лицензии выключена */
  licenseKey?: string;
  /** Сколько ждать, пока разбуженный компьютер подключится к кассе, мс (по умолчанию 90 секунд) */
  wakeWaitMs?: number;
}

export class Hall {
  readonly bookings: Bookings;
  /** Лицензия кассы: подписана сервером сайта; без неё или без ключа проверки касса работает как раньше */
  readonly license: License;
  private readonly wakeFn: (mac: string) => Promise<unknown>;
  private readonly wakeWaitMs: number;
  private link: PcLink = NO_LINK;
  readonly now: () => number;
  readonly tzOffsetMin: number;
  /** Гости с балансом: аккаунты и журнал движений. Деньги через кассу и сессии двигает зал */
  readonly guests: Guests;
  readonly games: Games;
  /** Бар: товары с сайта и продажи кассы */
  readonly bar: Bar;
  /** История связи: обрывы компьютеров и перерывы в работе кассы */
  readonly links: Links;
  readonly hardware: HardwareLog;

  constructor(
    private readonly db: Db,
    opts: HallOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.tzOffsetMin = opts.tzOffsetMin ?? 300;
    this.wakeFn = opts.wake ?? ((mac) => sendMagic(mac));
    this.wakeWaitMs = opts.wakeWaitMs ?? 90_000;
    this.guests = new Guests(db, this.now, () => ({ expireDays: this.guestRules.expireDays, rulesHash: this.rulesHash }));
    this.license = new License(db, this.now, opts.licenseKey ?? LICENSE_PUBLIC_KEY);
    this.games = new Games(db);
    this.links = new Links(db, this.now, this.tzOffsetMin);
    this.hardware = new HardwareLog(db);
    this.bookings = new Bookings(db, this.now, () => this.bookingRules, this.tzOffsetMin);
    this.bar = new Bar(db, {
      now: () => this.now(),
      guests: this.guests,
      shiftId: () => this.requireShift().id,
      sessionInfo: (id) => {
        const s = this.db.get<{ pc_name: string; guest_id: number | null; guest_name: string }>('SELECT pc_name, guest_id, guest_name FROM sessions WHERE id = ?', id);
        return s ? { pcName: s.pc_name, guestId: s.guest_id, guestName: s.guest_name } : null;
      },
      log: (kind, e) => this.log(kind, e),
    });
    // Сервер зала выключили посреди старта: компьютер не подтвердил — сессии не было
    this.db.run(`UPDATE sessions SET status = 'cancelled', ended_at = started_at WHERE status = 'starting'`);
  }

  attach(link: PcLink): void {
    this.link = link;
  }

  /* ============================== Настройки ============================== */

  get clubName(): string {
    return this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'clubName'`)?.value ?? 'Tillo';
  }

  /**
   * Постоянный номер этой кассы. Компьютер зала запоминает его и, если адрес кассы сменился, ищет в сети
   * кассу именно с этим номером — к чужой кассе (другой зал в той же сети) не подключится
   */
  get hallId(): string {
    const cur = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'hallId'`)?.value;
    if (cur) return cur;
    const id = randomUUID();
    this.db.run(`INSERT INTO settings (key, value) VALUES ('hallId', ?) ON CONFLICT (key) DO NOTHING`, id);
    return this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'hallId'`)!.value;
  }

  /**
   * Сертификат кассы для шифрованной связи с компьютерами зала и экраном по сети. Создаётся при первом обращении и хранится
   * в базе: копия базы на другом компьютере кассы сохраняет доверие программ на ПК (отпечаток тот же)
   */
  get tls(): TlsIdentity {
    const raw = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'tls'`)?.value;
    if (raw) {
      try {
        const cur = JSON.parse(raw) as TlsIdentity;
        if (identityValid(cur)) return cur;
      } catch {
        // Испорчено — выпускаем заново (компьютерам придётся подключиться кодом)
      }
    }
    const fresh = createIdentity(this.clubName);
    this.db.run(`INSERT INTO settings (key, value) VALUES ('tls', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(fresh));
    return fresh;
  }

  /** Отпечаток сертификата кассы — его видит администратор и сверяет программа на ПК */
  get tlsFingerprint(): string {
    return fingerprint(this.tls.cert);
  }

  /** ПИН выхода из программы на ПК: проверочная запись, сам ПИН нигде не хранится */
  get exitPin(): { salt: string; hash: string; iter: number } | null {
    const v = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'exitPin'`)?.value;
    return v ? (JSON.parse(v) as { salt: string; hash: string; iter: number }) : null;
  }

  /**
   * Задать (или убрать — null) ПИН выхода из программы на ПК. 6–8 цифр: проверочная запись лежит на каждом ПК,
   * короткий ПИН слишком легко подобрать. Компьютеры на связи получают его сразу, остальные — при подключении.
   */
  setExitPin(pin: string | null, operator: string): void {
    if (pin === null) this.db.run(`DELETE FROM settings WHERE key = 'exitPin'`);
    else {
      if (!/^\d{6,8}$/.test(pin)) throw new HallError('VALIDATION', 'ПИН выхода — от 6 до 8 цифр');
      const salt = randomBytes(16);
      const iter = 200_000;
      const value = JSON.stringify({ salt: salt.toString('base64'), hash: pbkdf2Sync(pin, salt, iter, 32, 'sha256').toString('base64'), iter });
      this.db.run(`INSERT INTO settings (key, value) VALUES ('exitPin', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, value);
    }
    this.log(pin === null ? 'exit_pin.remove' : 'exit_pin.set', { operator });
    for (const pc of this.db.all<{ id: number }>('SELECT id FROM pcs WHERE removed_at IS NULL')) void this.sync(pc.id);
  }

  /** Компьютерам можно подключаться по Wi-Fi. По умолчанию нет: кабель надёжнее, Wi-Fi в зале с телефонами обрывается */
  get wifiAllowed(): boolean {
    return this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'wifiAllowed'`)?.value === '1';
  }

  /**
   * Разрешить или запретить Wi-Fi. Уже подключённые по Wi-Fi не обрываются (у гостя может идти игра) —
   * запрет действует со следующего подключения
   */
  setWifiAllowed(on: boolean, operator: string): void {
    if (on) this.db.run(`INSERT INTO settings (key, value) VALUES ('wifiAllowed', '1') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
    else this.db.run(`DELETE FROM settings WHERE key = 'wifiAllowed'`);
    this.log('network.wifi', { operator, data: { on } });
  }

  /**
   * После гостя выходить из игровых аккаунтов (Steam, Epic, Battle.net, Riot…). По умолчанию да: иначе следующий гость
   * попадает в чужой аккаунт с картой. Выключают клубы, у которых игры куплены на аккаунтах клуба
   */
  get cleanupAccounts(): boolean {
    return this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'cleanupAccounts'`)?.value !== '0';
  }

  /** После сессии закрывать игры и программы, которые гость запустил. По умолчанию да: иначе игра остаётся следующему */
  get cleanupApps(): boolean {
    return this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'cleanupApps'`)?.value !== '0';
  }

  setCleanupApps(on: boolean, operator: string): void {
    if (on) this.db.run(`DELETE FROM settings WHERE key = 'cleanupApps'`);
    else this.db.run(`INSERT INTO settings (key, value) VALUES ('cleanupApps', '0') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
    this.log('cleanup.apps', { operator, data: { on } });
    for (const pc of this.db.all<{ id: number }>('SELECT id FROM pcs WHERE removed_at IS NULL')) void this.sync(pc.id);
  }

  setCleanupAccounts(on: boolean, operator: string): void {
    if (on) this.db.run(`DELETE FROM settings WHERE key = 'cleanupAccounts'`);
    else this.db.run(`INSERT INTO settings (key, value) VALUES ('cleanupAccounts', '0') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
    this.log('cleanup.accounts', { operator, data: { on } });
    for (const pc of this.db.all<{ id: number }>('SELECT id FROM pcs WHERE removed_at IS NULL')) void this.sync(pc.id);
  }

  /**
   * Снимки экрана компьютеров из кассы. По умолчанию выключено: это экран гостя — включает администратор.
   * Выключение доходит до компьютеров сразу: они перестают отвечать снимками, даже если касса попросит
   */
  get screenshotsAllowed(): boolean {
    return this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'screenshots'`)?.value === '1';
  }

  setScreenshotsAllowed(on: boolean, operator: string): void {
    if (on) this.db.run(`INSERT INTO settings (key, value) VALUES ('screenshots', '1') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
    else this.db.run(`DELETE FROM settings WHERE key = 'screenshots'`);
    this.log('screenshots.allow', { operator, data: { on } });
    for (const pc of this.db.all<{ id: number }>('SELECT id FROM pcs WHERE removed_at IS NULL')) void this.sync(pc.id);
  }

  /**
   * Звук выключен из кассы: компьютер → сессия, у которой выключили. Держится до конца этой сессии: у следующего
   * гостя звук обычный. Хранится в памяти — после перезапуска кассы звук снова включён
   */
  private readonly mutedFor = new Map<number, string>();

  /** Выключить или включить звук на компьютере с идущей сессией */
  setMuted(pcId: number, on: boolean, operator: string): void {
    this.pcRow(pcId);
    const s = this.openSession(pcId);
    if (on && (!s || s.status === 'starting')) throw new HallError('NO_SESSION', 'Звук выключают у идущей сессии: компьютер свободен');
    if (on) this.mutedFor.set(pcId, s!.ext_id);
    else this.mutedFor.delete(pcId);
    this.log(on ? 'pc.mute' : 'pc.unmute', { pcId, operator });
    void this.sync(pcId);
  }

  private isMuted(pcId: number, s: SessionRow | null | undefined): boolean {
    return !!s && this.mutedFor.get(pcId) === s.ext_id;
  }

  /* ---------- Список игр: изменения сразу уходят на компьютеры ---------- */

  addGame(i: GameInput, operator: string) {
    const g = this.games.add(i);
    this.log('game.add', { operator, data: { id: g.id, name: g.name } });
    this.syncAll();
    return g;
  }

  updateGame(id: number, i: GameInput, operator: string) {
    const g = this.games.update(id, i);
    this.log('game.update', { operator, data: { id, name: g.name } });
    this.syncAll();
    return g;
  }

  removeGame(id: number, operator: string): void {
    const g = this.games.get(id);
    this.games.remove(id, this.now());
    this.log('game.remove', { operator, data: { id, name: g.name } });
    this.syncAll();
  }

  /**
   * Много правок сразу (прайс с сайта, список компьютеров): всё или ничего, а компьютеры узнают один раз и после
   * записи — недописанный или отменённый прайс на экраны не попадает
   */
  private batch(fn: () => void): void {
    const held = new Set<number>();
    this.held = held;
    try {
      this.db.tx(fn);
    } finally {
      this.held = null;
    }
    for (const id of held) void this.sync(id);
  }

  private held: Set<number> | null = null;

  private syncAll(): void {
    for (const pc of this.db.all<{ id: number }>('SELECT id FROM pcs WHERE removed_at IS NULL')) void this.sync(pc.id);
  }

  /**
   * Запуск только из списка (по умолчанию выключен): игры из списка, их лаунчеры и разрешённые программы —
   * пути к программам или папкам, одинаковые на всех ПК
   */
  get appsControl(): { allowOnly: boolean; allowedApps: string[] } {
    const v = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'appsControl'`)?.value;
    const p = v ? (JSON.parse(v) as { allowOnly?: boolean; allowedApps?: string[] }) : {};
    return { allowOnly: !!p.allowOnly, allowedApps: Array.isArray(p.allowedApps) ? p.allowedApps : [] };
  }

  setAppsControl(patch: { allowOnly?: boolean; allowedApps?: string[] }, operator: string): { allowOnly: boolean; allowedApps: string[] } {
    const cur = this.appsControl;
    const allowedApps = patch.allowedApps
      ? [...new Set(patch.allowedApps.map((a) => a.trim().replace(/[\\/]+$/, '')).filter(Boolean))]
      : cur.allowedApps;
    for (const a of allowedApps) if (!/^[a-zA-Z]:\\/.test(a)) throw new HallError('VALIDATION', `Полный путь к программе или папке: «${a}»`);
    const next = { allowOnly: patch.allowOnly ?? cur.allowOnly, allowedApps: allowedApps.slice(0, 200) };
    this.db.run(`INSERT INTO settings (key, value) VALUES ('appsControl', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(next));
    this.log('apps.control', { operator, data: next });
    this.syncAll();
    return next;
  }

  /** Компьютер закрыл запрещённую программу — в журнал */
  noteBlocked(pcId: number, name: string, path: string): void {
    this.log('pc.blocked', { pcId, data: { name, path } });
  }

  /** За этим компьютером назвался другой с тем же ключом: диск склонировали вместе с программой */
  noteClone(pcId: number, machine: string): void {
    this.log('pc.clone', { pcId, data: { machine } });
  }

  /** Компьютер назвал своё железо; замену — в журнал: что было и что стало */
  noteHardware(pcId: number, told: Hardware): void {
    const change = this.db.tx(() => this.hardware.note(pcId, told, this.now()));
    if (change) this.log('pc.hardware', { pcId, data: change });
  }

  /** Администратор проверил замену железа */
  checkHardware(pcId: number, operator: string): void {
    this.pcRow(pcId);
    if (this.hardware.checked(pcId)) this.log('pc.hardware.check', { pcId, operator });
  }

  /** Кто и когда смотрел экран компьютера — в журнал */
  noteScreenshot(pcId: number, operator: string): void {
    this.log('pc.screenshot', { pcId, operator });
  }

  setClubName(name: string): void {
    this.db.run(`INSERT INTO settings (key, value) VALUES ('clubName', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, name.trim().slice(0, 60));
    this.syncAll();
  }

  /* ============================== Компьютеры ============================== */

  private pcRow(pcId: number): PcRow {
    const pc = this.db.get<PcRow>('SELECT id, ext_id, name, zone, key_hash, service, mac, call_at, call_ack_at, version FROM pcs WHERE id = ? AND removed_at IS NULL', pcId);
    if (!pc) throw new HallError('PC_NOT_FOUND', 'Компьютер не найден');
    return pc;
  }

  /** Новый компьютер зала и код, который вводят на нём при первом запуске программы */
  addPc(p: { name: string; zone?: string; mac?: string }, operator = ''): { id: number; code: string; expiresAt: number } {
    const name = p.name.trim();
    const mac = this.macOf(p.mac);
    if (!name) throw new HallError('VALIDATION', 'Укажите название компьютера');
    if (this.db.get('SELECT 1 FROM pcs WHERE name = ? AND removed_at IS NULL', name)) throw new HallError('DUPLICATE', `Компьютер «${name}» уже есть`);
    this.license.assertPcCount((this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM pcs WHERE removed_at IS NULL')?.n ?? 0) + 1);
    const sort = (this.db.get<{ n: number }>('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM pcs')?.n ?? 1);
    const { id } = this.db.run('INSERT INTO pcs (ext_id, name, zone, sort, created_at, mac) VALUES (?, ?, ?, ?, ?, ?)', randomUUID(), name, (p.zone ?? '').trim(), sort, this.now(), mac);
    this.log('pc.add', { pcId: id, operator, data: { name } });
    return { id, ...this.newPairCode(id) };
  }

  /** Новый код подключения: 6 цифр на 10 минут. Прежний ключ действует, пока новым кодом не воспользовались */
  newPairCode(pcId: number): { code: string; expiresAt: number } {
    this.pcRow(pcId);
    const expiresAt = this.now() + CODE_MINUTES * MINUTE;
    for (let i = 0; i < 20; i++) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      try {
        this.db.run('UPDATE pcs SET pair_code_hash = ?, pair_expires = ? WHERE id = ?', hash(code), expiresAt, pcId);
        return { code, expiresAt };
      } catch {
        // Такой код уже выдан другому компьютеру — берём следующий
      }
    }
    throw new HallError('CODE_BUSY', 'Не удалось выдать код — попробуйте ещё раз');
  }

  /* ---------- Один код на весь зал ---------- */

  /** Сколько действует общий код зала: час — за это время ставят программу на ПК по очереди */
  private static readonly ENROLL_MINUTES = 60;

  /** Общий код зала, если он включён: компьютеры, введя его, сами заводятся в кассе (имя — по имени компьютера в Windows) */
  get enrollment(): { code: string; until: number; zone: string; added: number } | null {
    const raw = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'enroll'`)?.value;
    if (!raw) return null;
    const e = JSON.parse(raw) as { code: string; until: number; zone: string; added: number };
    return e.until > this.now() ? e : null;
  }

  /** Включить общий код на час (повторно — новый код); zone — зона для новых компьютеров */
  startEnrollment(zone = '', operator = ''): { code: string; until: number; zone: string; added: number } {
    let code = '';
    for (let i = 0; i < 20; i++) {
      const c = String(randomInt(0, 1_000_000)).padStart(6, '0');
      if (!this.db.get('SELECT 1 FROM pcs WHERE pair_code_hash = ?', hash(c))) {
        code = c;
        break;
      }
    }
    if (!code) throw new HallError('CODE_BUSY', 'Не удалось выдать код — попробуйте ещё раз');
    const e = { code, until: this.now() + Hall.ENROLL_MINUTES * MINUTE, zone: zone.trim().slice(0, 40), added: 0 };
    this.saveEnrollment(e);
    this.log('pc.enroll_start', { operator, data: { zone: e.zone } });
    return e;
  }

  stopEnrollment(operator = ''): void {
    this.db.run(`DELETE FROM settings WHERE key = 'enroll'`);
    this.log('pc.enroll_stop', { operator });
  }

  private saveEnrollment(e: { code: string; until: number; zone: string; added: number }): void {
    this.db.run(`INSERT INTO settings (key, value) VALUES ('enroll', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(e));
  }

  /** Новый компьютер по общему коду: найти уже заведённый с таким именем машины, у которого нет ключа, или завести нового */
  private enrollPc(e: { zone: string; added: number }, machine: string): number | null {
    const base = machine.replace(/\s*·.*$/, '').trim().slice(0, 40) || 'ПК';
    const same = this.db.get<{ id: number; key_hash: string | null }>('SELECT id, key_hash FROM pcs WHERE machine = ? AND removed_at IS NULL', machine.slice(0, 100));
    if (same) {
      // Этот компьютер уже в зале: переподключить можно, только если ключа у него нет (иначе — кодом ПК из кассы)
      return same.key_hash ? null : same.id;
    }
    let name = base;
    for (let n = 2; this.db.get('SELECT 1 FROM pcs WHERE name = ? AND removed_at IS NULL', name); n++) name = `${base} ${n}`;
    try {
      return this.addPc({ name, zone: e.zone }).id;
    } catch (err) {
      if (err instanceof HallError) {
        this.log('pc.enroll_refused', { data: { name, reason: err.code } });
        return null;
      }
      throw err;
    }
  }

  /** Программа на ПК ввела код: выдаём постоянный ключ. Код одноразовый; прежний ключ этого ПК перестаёт действовать */
  claimPairCode(code: string, machine: string, version: string): { pcId: number; key: string; name: string } | null {
    const pc = this.db.get<{ id: number; name: string }>(
      'SELECT id, name FROM pcs WHERE pair_code_hash = ? AND pair_expires > ? AND removed_at IS NULL',
      hash(code),
      this.now(),
    );
    if (!pc) {
      const e = this.enrollment;
      if (!e || e.code !== code) return null;
      const id = this.enrollPc(e, machine);
      if (id === null) return null;
      this.saveEnrollment({ ...e, added: e.added + 1 });
      return this.finishPair(id, machine, version);
    }
    return this.finishPair(pc.id, machine, version);
  }

  // Подключили кодом — может быть и другой компьютер: прежнее железо не сравниваем
  private finishPair(pcId: number, machine: string, version: string): { pcId: number; key: string; name: string } {
    const pc = this.pcRow(pcId);
    const key = randomBytes(32).toString('base64url');
    this.db.run(
      'UPDATE pcs SET key_hash = ?, pair_code_hash = NULL, pair_expires = NULL, paired_at = ?, machine = ?, version = ?, hardware = NULL, hardware_at = NULL, hardware_was = NULL WHERE id = ?',
      hash(key), this.now(), machine.slice(0, 100), version.slice(0, 40), pc.id,
    );
    this.log('pc.pair', { pcId: pc.id, data: { machine } });
    return { pcId: pc.id, key, name: pc.name };
  }

  /** Компьютер по ключу из hello */
  pcByKey(key: string, machine = '', version = ''): { id: number; name: string } | null {
    const pc = this.db.get<{ id: number; name: string }>('SELECT id, name FROM pcs WHERE key_hash = ? AND removed_at IS NULL', hash(key));
    if (!pc) return null;
    if (version) this.db.run('UPDATE pcs SET machine = ?, version = ? WHERE id = ?', machine.slice(0, 100), version.slice(0, 40), pc.id);
    return pc;
  }

  /** Включить компьютер по сети (магический пакет). Нужен MAC компьютера — он вводится в карточке ПК или при загрузке списка */
  async wakePc(pcId: number, operator = ''): Promise<{ sent: boolean }> {
    const pc = this.pcRow(pcId);
    if (!pc.mac) throw new HallError('NO_MAC', `У «${pc.name}» не указан сетевой адрес (MAC): впишите его в карточке компьютера`);
    if ((await this.wakeFn(pc.mac)) === 0) throw new HallError('WAKE_FAILED', 'Команда включения не ушла: у компьютера кассы нет сети');
    this.log('pc.wake', { pcId, operator, data: { mac: pc.mac } });
    return { sent: true };
  }

  /** Разбудить и ждать, пока компьютер не подключится к кассе (до wakeWaitMs); true — подключился */
  private async wakeAndWait(pc: PcRow, operator = ''): Promise<boolean> {
    await this.wakePc(pc.id, operator).catch(() => undefined);
    const until = Date.now() + this.wakeWaitMs;
    while (Date.now() < until) {
      if (this.link.isOnline(pc.id)) return true;
      await new Promise((r) => setTimeout(r, Math.min(500, this.wakeWaitMs)));
    }
    return this.link.isOnline(pc.id);
  }

  /* ---------- Выпуски программы ПК (обновление без выезда) ---------- */

  /** Папка выпусков: подключается при запуске кассы; нет — раздел обновлений выключен */
  updates: Updates | null = null;

  attachUpdates(u: Updates): void {
    this.updates = u;
  }

  /** Какой выпуск раздаём: версия и «поставить сразу, когда компьютер свободен»; null — ничего не раздаём */
  get rollout(): { version: string; auto: boolean } | null {
    const raw = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'updateRollout'`)?.value;
    return raw ? (JSON.parse(raw) as { version: string; auto: boolean }) : null;
  }

  /**
   * Начать раздачу выпуска всем компьютерам (null — остановить). Раздавать можно только проверенный выпуск — с верной подписью и целым файлом.
   * Старую версию раздают так же: это откат на прошлую версию.
   */
  setRollout(version: string | null, auto: boolean, operator = ''): void {
    if (version === null) {
      this.db.run(`DELETE FROM settings WHERE key = 'updateRollout'`);
    } else {
      const r = this.updates?.get(version);
      if (!r) throw new HallError('RELEASE_BAD', 'Этот выпуск нельзя раздавать: нет проверенной подписи или файла');
      this.db.run(`INSERT INTO settings (key, value) VALUES ('updateRollout', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify({ version, auto }));
    }
    this.log('update.rollout', { operator, data: { version, auto: version !== null && auto } });
    this.syncAll();
  }

  /** Версия программы на компьютере, как она сообщила при подключении */
  pcVersion(pcId: number): string {
    return this.db.get<{ version: string }>('SELECT version FROM pcs WHERE id = ?', pcId)?.version ?? '';
  }

  /** Что компьютеру с этой версией программы предложить: выпуск раздачи, если он отличается от стоящего */
  private updateFor(current: string): NonNullable<PcState['update']> | null {
    const ro = this.rollout;
    if (!ro || ro.version === current) return null;
    const r: ReleaseView | null = this.updates?.get(ro.version) ?? null;
    return r ? { version: r.version, size: r.size, sha256: r.sha256, signature: r.signature, auto: ro.auto } : null;
  }

  /* ---------- «Позвать администратора» ---------- */

  /** Сколько экран гостя показывает «администратор идёт» после ответа кассира */
  private static readonly COMING_MS = 15_000;

  /** Гость нажал кнопку на экране: в кассе загорается компьютер. Повторное нажатие, пока не ответили, ничего не меняет */
  callAdmin(pcId: number): void {
    const pc = this.db.get<{ call_at: number | null }>('SELECT call_at FROM pcs WHERE id = ? AND removed_at IS NULL', pcId);
    if (!pc || pc.call_at !== null) return;
    this.db.run('UPDATE pcs SET call_at = ?, call_ack_at = NULL WHERE id = ?', this.now(), pcId);
    this.log('pc.call', { pcId });
    void this.sync(pcId);
  }

  /** Кассир нажал «Иду»: вызов снят, гость видит «Администратор идёт» несколько секунд */
  ackCall(pcId: number, operator = ''): void {
    this.pcRow(pcId);
    this.db.run('UPDATE pcs SET call_at = NULL, call_ack_at = ? WHERE id = ?', this.now(), pcId);
    this.log('pc.call.ack', { pcId, operator });
    void this.sync(pcId);
  }

  /** Экран компьютера, на который пора вывести или убрать «Забронирован», и неявки: бронь снимается, компьютер свободен */
  private readonly shownReservation = new Map<number, string>();

  private tickBookings(): void {
    const expired = this.bookings.expireNoShows();
    for (const id of expired) this.log('booking.noshow', { pcId: id });
    const watch = new Set([...this.bookings.watched(), ...this.shownReservation.keys(), ...expired]);
    for (const pcId of watch) {
      const hold = this.bookings.holdFor(pcId);
      const key = hold ? `${hold.id}` : '';
      if ((this.shownReservation.get(pcId) ?? '') === key && !expired.includes(pcId)) continue;
      if (key) this.shownReservation.set(pcId, key);
      else this.shownReservation.delete(pcId);
      void this.sync(pcId);
    }
  }

  /** «Администратор идёт» на экране гостя гаснет само */
  private clearComing(): void {
    const stale = this.db.all<{ id: number }>('SELECT id FROM pcs WHERE call_ack_at IS NOT NULL AND call_ack_at <= ?', this.now() - Hall.COMING_MS);
    for (const p of stale) {
      this.db.run('UPDATE pcs SET call_ack_at = NULL WHERE id = ?', p.id);
      void this.sync(p.id);
    }
  }

  /** MAC из ввода: пусто — «не указан», неверный — ошибка */
  private macOf(input: string | undefined): string {
    const raw = (input ?? '').trim();
    if (!raw) return '';
    const mac = normalizeMac(raw);
    if (!mac) throw new HallError('VALIDATION', 'Сетевой адрес (MAC) — 12 знаков 0–9, A–F, например AA:BB:CC:DD:EE:FF');
    return mac;
  }

  /**
   * Загрузка списка компьютеров (из GameClass и т. п.): новые добавляются без кода подключения, у уже заведённых
   * (по названию) обновляются зона и MAC — но зона не меняется, пока на ПК идёт сессия. Всё или ничего.
   * dryRun — только показать, что произойдёт.
   */
  importPcs(text: string, opts: { dryRun?: boolean; operator?: string } = {}): { lines: Array<PcImportLine & { action: 'add' | 'update' | 'skip' }>; added: number; updated: number; problems: number } {
    const parsed = parsePcList(text);
    if (parsed.length === 0) throw new HallError('VALIDATION', 'В списке нет ни одного компьютера');
    if (parsed.length > 200) throw new HallError('VALIDATION', 'В списке больше 200 компьютеров — загрузите частями');
    const lines = parsed.map((l) => {
      let problem = l.problem;
      const exists = this.db.get<{ id: number; zone: string }>('SELECT id, zone FROM pcs WHERE name = ? AND removed_at IS NULL', l.name);
      if (!problem && exists && exists.zone !== l.zone && this.openSession(exists.id)) problem = `«${l.name}»: зону меняют, когда нет сессии`;
      return { ...l, problem, action: problem ? ('skip' as const) : exists ? ('update' as const) : ('add' as const) };
    });
    const problems = lines.filter((l) => l.problem).length;
    const out = { lines, added: lines.filter((l) => l.action === 'add').length, updated: lines.filter((l) => l.action === 'update').length, problems };
    if (opts.dryRun) return out;
    if (problems) throw new HallError('VALIDATION', `В списке ${problems} строк с ошибками — исправьте их или уберите`);
    this.batch(() => {
      for (const l of lines) {
        if (l.action === 'add') this.addPc({ name: l.name, zone: l.zone, mac: l.mac }, opts.operator);
        else {
          const pc = this.db.get<{ id: number }>('SELECT id FROM pcs WHERE name = ? AND removed_at IS NULL', l.name)!;
          this.db.run('UPDATE pcs SET zone = ?, mac = CASE WHEN ? <> \'\' THEN ? ELSE mac END WHERE id = ?', l.zone, l.mac, l.mac, pc.id);
          void this.sync(pc.id);
        }
      }
      this.log('pc.import', { operator: opts.operator, data: { added: out.added, updated: out.updated } });
    });
    return out;
  }

  renamePc(pcId: number, p: { name: string; zone?: string; mac?: string }, operator = ''): void {
    const pc = this.pcRow(pcId);
    const name = p.name.trim();
    if (!name) throw new HallError('VALIDATION', 'Укажите название компьютера');
    if (this.db.get('SELECT 1 FROM pcs WHERE name = ? AND id <> ? AND removed_at IS NULL', name, pcId)) throw new HallError('DUPLICATE', `Компьютер «${name}» уже есть`);
    const zone = (p.zone ?? pc.zone).trim();
    if (zone !== pc.zone && this.openSession(pcId)) throw new HallError('PC_BUSY', 'Зону меняют, когда на компьютере нет сессии');
    const mac = p.mac === undefined ? undefined : this.macOf(p.mac);
    this.batch(() => {
      this.db.run('UPDATE pcs SET name = ?, zone = ?, mac = COALESCE(?, mac) WHERE id = ?', name, zone, mac ?? null, pcId);
      // Другая зона — другая цена часа
      if (name !== pc.name || zone !== pc.zone) this.log('pc.rename', { pcId, operator, data: { was: pc.name, name, wasZone: pc.zone, zone } });
      void this.sync(pcId);
    });
  }

  /** На обслуживании: гостя не посадить, на экране — пометка */
  setService(pcId: number, on: boolean, operator = ''): void {
    this.pcRow(pcId);
    if (on && this.openSession(pcId)) throw new HallError('PC_BUSY', 'Сначала завершите сессию на этом компьютере');
    this.db.run('UPDATE pcs SET service = ? WHERE id = ?', on ? 1 : 0, pcId);
    this.log('pc.service', { pcId, operator, data: { on } });
    void this.sync(pcId);
  }

  /** Убрать компьютер из зала: ключ перестаёт действовать, история сессий остаётся */
  removePc(pcId: number, operator = ''): void {
    this.pcRow(pcId);
    if (this.openSession(pcId)) throw new HallError('PC_BUSY', 'Сначала завершите сессию на этом компьютере');
    const booked = this.bookings.nextFor(pcId);
    if (booked) throw new HallError('PC_BOOKED', `На этот компьютер есть бронь на «${booked.guestName}» — сначала снимите её или перенесите`);
    this.db.run('UPDATE pcs SET removed_at = ?, key_hash = NULL, pair_code_hash = NULL WHERE id = ?', this.now(), pcId);
    this.log('pc.remove', { pcId, operator });
    this.link.drop(pcId);
    // Убран из зала — ждать его возвращения больше незачем
    this.links.back(pcId);
  }

  /* ============================== Тарифы и пакеты ============================== */

  /** Тариф зоны. Зона '' — общий тариф: он действует для зон, у которых своего нет. Прежняя цена остаётся в журнале */
  setTariff(t: { zone?: string; hourlyRate: number; bands?: Band[] }, operator = ''): void {
    const zone = (t.zone ?? '').trim();
    const row = () => this.db.get<{ hourly_rate: number; bands: string }>('SELECT hourly_rate, bands FROM tariffs WHERE zone = ?', zone);
    this.batch(() => {
      const was = row();
      this.putTariff(t);
      this.log('prices.tariff', { operator, data: { zone, was: was?.hourly_rate ?? null, now: t.hourlyRate, bands: (was?.bands ?? '[]') !== row()!.bands } });
      this.syncAll();
    });
  }

  private putTariff(t: { zone?: string; hourlyRate: number; bands?: Band[] }): void {
    if (!Number.isInteger(t.hourlyRate) || t.hourlyRate < 0) throw new HallError('VALIDATION', 'Цена часа — целое число сумов');
    const bands: Band[] = (t.bands ?? []).map((b) => {
      const days = normalizeDays(b.days);
      return days ? { from: b.from, to: b.to, hourlyRate: b.hourlyRate, days } : { from: b.from, to: b.to, hourlyRate: b.hourlyRate };
    });
    for (const b of bands) {
      const ok = [b.from, b.to].every((m) => Number.isInteger(m) && m >= 0 && m <= 1440) && Number.isInteger(b.hourlyRate) && b.hourlyRate >= 0 && b.from !== b.to;
      if (!ok) throw new HallError('VALIDATION', 'Промежуток тарифа задан неверно');
    }
    for (const b of t.bands ?? []) if (b.days && !b.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) throw new HallError('VALIDATION', 'Дни недели в тарифе заданы неверно');
    this.db.run(
      'INSERT INTO tariffs (zone, hourly_rate, bands) VALUES (?, ?, ?) ON CONFLICT (zone) DO UPDATE SET hourly_rate = excluded.hourly_rate, bands = excluded.bands',
      (t.zone ?? '').trim(), t.hourlyRate, JSON.stringify(bands),
    );
  }

  /** Тариф зоны; guestId — гость с аккаунтом: к тарифу добавляется его скидка по накопленным тратам */
  tariffFor(zone: string, guestId?: number | null): Tariff {
    const t = this.baseTariff(zone);
    const d = this.discountFor(guestId);
    return d > 0 ? { ...t, discountPct: d } : t;
  }

  private baseTariff(zone: string): Tariff {
    const r =
      this.db.get<{ zone: string; hourly_rate: number; bands: string }>('SELECT zone, hourly_rate, bands FROM tariffs WHERE zone = ?', zone) ??
      this.db.get<{ zone: string; hourly_rate: number; bands: string }>(`SELECT zone, hourly_rate, bands FROM tariffs WHERE zone = ''`);
    if (!r) throw new HallError('NO_TARIFF', zone ? `Для зоны «${zone}» не задан тариф` : 'Не задан тариф');
    return { zone: r.zone, hourlyRate: r.hourly_rate, bands: JSON.parse(r.bands) as Band[] };
  }

  listTariffs(): Tariff[] {
    return this.db
      .all<{ zone: string; hourly_rate: number; bands: string }>('SELECT zone, hourly_rate, bands FROM tariffs ORDER BY zone')
      .map((r) => ({ zone: r.zone, hourlyRate: r.hourly_rate, bands: JSON.parse(r.bands) as Band[] }));
  }

  /** Убрать тариф зоны: зона снова считается по общему. Общий тариф не удаляется */
  removeTariff(name: string, operator = ''): void {
    const zone = name.trim();
    if (!zone) throw new HallError('VALIDATION', 'Общий тариф не удаляется — измените его цену');
    this.batch(() => {
      const was = this.db.get<{ hourly_rate: number }>('SELECT hourly_rate FROM tariffs WHERE zone = ?', zone);
      if (!was) return;
      this.db.run('DELETE FROM tariffs WHERE zone = ?', zone);
      this.log('prices.tariff_remove', { operator, data: { zone, was: was.hourly_rate } });
      this.syncAll();
    });
  }

  /** Цены ведёт владелец на сайте: в кассе их не правят, касса забирает прайс при обмене */
  get pricesFromSite(): boolean {
    return this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'pricesFromSite'`)?.value === '1';
  }

  /** Правка цен в кассе — только если их не ведёт сайт */
  assertLocalPrices(): void {
    if (this.pricesFromSite) throw new HallError('PRICES_FROM_SITE', 'Цены задаёт владелец на сайте Tillo: Настройки → «ПК-зал» → «Цены зала»');
  }

  /**
   * Прайс с сайта целиком: тарифы зон заменяются, пакеты — по номеру пакета на сайте (новые добавляются,
   * изменённые меняются, убранные с сайта и заведённые в кассе вручную уходят из продажи; в уже проданных
   * сессиях пакет остаётся). Всё или ничего: прайс с ошибкой не трогает действующие цены.
   */
  applySitePrices(p: { tariffs: Array<{ zone: string; hourlyRate: number; bands: Band[] }>; packages: Array<Omit<Package, 'id'> & { key: string }> }): void {
    this.batch(() => {
      this.db.run('DELETE FROM tariffs');
      for (const t of p.tariffs) this.putTariff(t);
      const keep = new Set<number>();
      for (const pkg of p.packages) {
        const found = this.db.get<{ id: number }>('SELECT id FROM packages WHERE cloud_key = ?', pkg.key);
        if (found) this.db.run('UPDATE packages SET active = 1 WHERE id = ?', found.id);
        const id = this.putPackage({ ...pkg, id: found?.id });
        this.db.run('UPDATE packages SET cloud_key = ? WHERE id = ?', pkg.key, id);
        keep.add(id);
      }
      for (const r of this.db.all<{ id: number }>('SELECT id FROM packages WHERE active = 1')) if (!keep.has(r.id)) this.db.run('UPDATE packages SET active = 0 WHERE id = ?', r.id);
      this.db.run(`INSERT INTO settings (key, value) VALUES ('pricesFromSite', '1') ON CONFLICT (key) DO UPDATE SET value = '1'`);
      this.log('prices.site', { data: { tariffs: p.tariffs.length, packages: p.packages.length } });
      this.syncAll();
    });
  }

  /** Касса отключена от сайта — цены снова ведёт сама (действующий прайс остаётся) */
  releaseSitePrices(): void {
    this.db.run(`DELETE FROM settings WHERE key = 'pricesFromSite'`);
  }

  /* ---------- Фирменный стиль ---------- */

  private get brand(): { mark: string; accent: string; logo: string } | null {
    const v = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'brand'`)?.value;
    return v ? (JSON.parse(v) as { mark: string; accent: string; logo: string }) : null;
  }

  /** Метка вида, который уже на экранах; '' — обычный */
  get brandMark(): string {
    return this.brand?.mark ?? '';
  }

  /** Вид с сайта — на все экраны; null — обычный. Картинку, которую компьютер не покажет, не берём: будет буква названия */
  setBrand(b: { mark: string; accent: string; logo: { hash: string; data: string } | null } | null): void {
    if (!b && !this.brand) return;
    if (b && !/^#[0-9a-f]{6}$/.test(b.accent)) throw new HallError('VALIDATION', 'Сайт прислал непонятный цвет клуба');
    const logo = b?.logo && isLogo(b.logo) ? b.logo : null;
    this.batch(() => {
      this.db.run(`DELETE FROM settings WHERE key IN ('brand', 'brandLogo')`);
      if (b) this.db.run(`INSERT INTO settings (key, value) VALUES ('brand', ?)`, JSON.stringify({ mark: b.mark, accent: b.accent, logo: logo?.hash ?? '' }));
      if (logo) this.db.run(`INSERT INTO settings (key, value) VALUES ('brandLogo', ?)`, logo.data);
      this.syncAll();
    });
  }

  /** Файл логотипа для компьютера; отпечаток не тот (вид уже сменили) — null */
  brandLogo(hash: string): Buffer | null {
    if (!hash || this.brand?.logo !== hash) return null;
    const v = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'brandLogo'`)?.value;
    return v ? Buffer.from(v, 'base64') : null;
  }

  zoneOf(pcId: number): string {
    return this.pcRow(pcId).zone;
  }

  savePackage(p: Omit<Package, 'id'> & { id?: number }, operator = ''): number {
    let id = 0;
    this.batch(() => {
      const was = p.id ? this.db.get<{ price: number }>('SELECT price FROM packages WHERE id = ?', p.id) : undefined;
      id = this.putPackage(p);
      this.log('prices.package', { operator, data: { name: p.name.trim(), was: was?.price ?? null, now: p.price } });
      this.syncAll();
    });
    return id;
  }

  private putPackage(p: Omit<Package, 'id'> & { id?: number }): number {
    if (!p.name.trim()) throw new HallError('VALIDATION', 'Укажите название пакета');
    if ((p.minutes === null) === (p.untilMinute === null)) throw new HallError('VALIDATION', 'У пакета задаётся либо длительность, либо время окончания');
    if (p.minutes !== null && (p.minutes < 1 || p.minutes > MAX_MINUTES)) throw new HallError('VALIDATION', 'Длительность пакета — от 1 минуты до 3 суток');
    const args = [p.name.trim(), p.zone.trim(), p.minutes, p.untilMinute, p.price, p.saleFrom, p.saleTo] as const;
    if (p.id) {
      const r = this.db.run('UPDATE packages SET name = ?, zone = ?, minutes = ?, until_minute = ?, price = ?, sale_from = ?, sale_to = ? WHERE id = ? AND active = 1', ...args, p.id);
      if (!r.changes) throw new HallError('NOT_FOUND', 'Пакет не найден');
      return p.id;
    }
    return this.db.run('INSERT INTO packages (name, zone, minutes, until_minute, price, sale_from, sale_to) VALUES (?, ?, ?, ?, ?, ?, ?)', ...args).id;
  }

  /** Пакет убирают из продажи; в уже проданных сессиях он остаётся */
  removePackage(id: number, operator = ''): void {
    this.batch(() => {
      const was = this.db.get<{ name: string; price: number }>('SELECT name, price FROM packages WHERE id = ? AND active = 1', id);
      if (!was) return;
      this.db.run('UPDATE packages SET active = 0 WHERE id = ?', id);
      this.log('prices.package_remove', { operator, data: { name: was.name, was: was.price } });
      this.syncAll();
    });
  }

  listPackages(): Package[] {
    return this.db
      .all<{ id: number; name: string; zone: string; minutes: number | null; until_minute: number | null; price: number; sale_from: number | null; sale_to: number | null }>(
        'SELECT id, name, zone, minutes, until_minute, price, sale_from, sale_to FROM packages WHERE active = 1 ORDER BY id',
      )
      .map((r) => ({ id: r.id, name: r.name, zone: r.zone, minutes: r.minutes, untilMinute: r.until_minute, price: r.price, saleFrom: r.sale_from, saleTo: r.sale_to }));
  }

  /**
   * Сколько минут и денег в покупке, если время пойдёт с момента from: для старта — сейчас,
   * для продления — с конца уже купленного. Касса показывает это до оплаты.
   */
  quote(zone: string, p: Purchase, from = this.now(), guestId?: number | null): { minutes: number; amount: number; title: string } {
    const tariff = this.tariffFor(zone, guestId);
    if (p.mode === 'time') {
      const minutes = p.minutes ?? 0;
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MINUTES) throw new HallError('VALIDATION', 'Время — от 1 минуты до 3 суток');
      return { minutes, amount: priceForMinutes(tariff, from, minutes, this.tzOffsetMin), title: '' };
    }
    if (p.mode === 'amount') {
      const amount = p.amount ?? 0;
      if (!Number.isInteger(amount) || amount < 1) throw new HallError('VALIDATION', 'Укажите сумму');
      const minutes = minutesForAmount(tariff, from, amount, this.tzOffsetMin, MAX_MINUTES);
      if (minutes < 1) throw new HallError('TOO_LITTLE', 'На эту сумму не хватает и на минуту');
      return { minutes, amount, title: '' };
    }
    const pkg = this.listPackages().find((x) => x.id === p.packageId);
    if (!pkg) throw new HallError('NOT_FOUND', 'Пакет не найден');
    if (pkg.zone && pkg.zone !== zone) throw new HallError('WRONG_ZONE', `Пакет «${pkg.name}» — для зоны «${pkg.zone}»`);
    if (!packageOnSale(pkg, this.now(), this.tzOffsetMin)) throw new HallError('NOT_ON_SALE', `Пакет «${pkg.name}» сейчас не продаётся`);
    // Скидка на пакеты — только если клуб так решил
    const d = this.discountRules.packages ? this.discountFor(guestId) : 0;
    return { minutes: packageMinutes(pkg, from, this.tzOffsetMin), amount: d > 0 ? roundUp((pkg.price * (100 - d)) / 100) : pkg.price, title: pkg.name };
  }

  /* ============================== Сессии ============================== */

  private openSession(pcId: number): SessionRow | undefined {
    return this.db.get<SessionRow>(`SELECT * FROM sessions WHERE pc_id = ? AND status IN ('starting', 'active', 'paused')`, pcId);
  }

  private sessionRow(id: number): SessionRow {
    const s = this.db.get<SessionRow>('SELECT * FROM sessions WHERE id = ?', id);
    if (!s) throw new HallError('NOT_FOUND', 'Сессия не найдена');
    return s;
  }

  private running(id: number): SessionRow {
    const s = this.sessionRow(id);
    if (s.status !== 'active' && s.status !== 'paused') throw new HallError('NOT_ACTIVE', 'Сессия уже завершена');
    return s;
  }

  private segments(sessionId: number): Segment[] {
    return this.db.all<{ from_ms: number; to_ms: number | null }>('SELECT from_ms, to_ms FROM session_segments WHERE session_id = ? ORDER BY id', sessionId).map((r) => ({ from: r.from_ms, to: r.to_ms }));
  }

  private view(s: SessionRow): SessionView {
    const now = this.now();
    const until = s.ended_at ?? now;
    let remainingMs: number | null = null;
    if (s.ends_at !== null && (s.status === 'active' || s.status === 'paused' || s.status === 'starting')) {
      remainingMs = Math.max(0, s.ends_at - (s.paused_at ?? now));
    }
    return {
      id: s.id,
      extId: s.ext_id,
      pcId: s.pc_id,
      pcName: s.pc_name,
      zone: s.zone,
      guestName: s.guest_name,
      guestId: s.guest_id,
      mode: s.mode,
      status: s.status,
      startedAt: s.started_at,
      endsAt: s.ends_at,
      pausedAt: s.paused_at,
      endedAt: s.ended_at,
      plannedMinutes: s.planned_minutes,
      playedMinutes: playedMinutes(this.segments(s.id), until),
      remainingMs,
      paid: s.paid,
      charge: s.charge,
      refund: s.refund,
      cash: s.cash,
      card: s.card,
      other: s.other,
      balance: s.balance,
      self: s.operator === 'гость',
    };
  }

  session(id: number): SessionView {
    return this.view(this.sessionRow(id));
  }

  /** Что должно быть на экране компьютера прямо сейчас */
  stateFor(pcId: number): PcState {
    const pc = this.pcRow(pcId);
    const s = this.openSession(pcId);
    return this.stateOf(pc, s && s.status !== 'starting' ? s : null);
  }

  /**
   * Цены зоны для экрана блокировки: час, промежутки суток с другой ценой, пакеты, которые можно купить сейчас.
   * Готовые строки (деньги по-русски), не больше восьми
   */
  priceLines(zone: string): Array<{ title: string; price: string }> {
    const money = (n: number) => `${n.toLocaleString('ru-RU').replace(/[\u00a0\u202f]/g, ' ')} сум`;
    const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const lines: Array<{ title: string; price: string }> = [];
    try {
      const t = this.tariffFor(zone);
      lines.push({ title: '1 час', price: money(t.hourlyRate) });
      for (const b of t.bands) lines.push({ title: `${daysLabel(b.days) ? daysLabel(b.days) + ' ' : ''}${hhmm(b.from)}–${hhmm(b.to)}`, price: `${money(b.hourlyRate)}/час` });
    } catch {
      return [];
    }
    const now = this.now();
    for (const p of this.listPackages()) {
      if (p.zone && p.zone !== zone) continue;
      if (!packageOnSale(p, now, this.tzOffsetMin)) continue;
      lines.push({ title: p.name, price: money(p.price) });
    }
    return lines.slice(0, 8);
  }

  private stateOf(pc: PcRow, s: SessionRow | null): PcState {
    const paused = !!s && s.status === 'paused';
    return {
      club: this.clubName,
      exitPin: this.exitPin,
      cleanup: { accounts: this.cleanupAccounts, apps: this.cleanupApps },
      screenshots: this.screenshotsAllowed,
      muted: this.isMuted(pc.id, s),
      ...this.appsControl,
      games: this.games.forZone(pc.zone).map(({ id, name, category, kind, launch, args }) => ({ id, name, category, kind, launch, args })),
      pcName: pc.name,
      zone: pc.zone,
      update: this.updateFor(pc.version),
      reservation: (() => {
        const h = s ? null : this.bookings.holdFor(pc.id);
        return h ? { guest: h.guestName, from: h.from, to: h.to } : null;
      })(),
      call: pc.call_at !== null ? 'wait' : pc.call_ack_at !== null ? 'coming' : '',
      brand: this.brand && { accent: this.brand.accent, logo: this.brand.logo },
      rulesText: this.guestRules.rulesText,
      loginIdleSec: this.guestRules.loginIdleSec,
      monitorOffMin: this.guestRules.monitorOffMin,
      prices: this.priceLines(pc.zone),
      tzOffsetMin: this.tzOffsetMin,
      locked: !s || paused,
      service: !!pc.service,
      session: s
        ? {
            id: s.ext_id,
            guest: s.guest_name,
            endsAt: paused ? null : s.ends_at,
            paused,
            remainingMs: paused && s.ends_at !== null && s.paused_at !== null ? Math.max(0, s.ends_at - s.paused_at) : null,
            account: s.guest_id !== null,
            spent: s.ends_at === null ? this.spentOf(s) : null,
          }
        : null,
    };
  }

  /** Сколько наиграно в сессии без лимита: та же сумма, что кассир увидит при завершении */
  private spentOf(s: SessionRow): { minutes: number; sum: number } {
    const { until, charge } = this.settle(s, this.now());
    return { minutes: playedMinutes(this.segments(s.id).map((x) => ({ from: x.from, to: x.to ?? until })), until), sum: charge };
  }

  /** Наигранное по всем идущим сессиям без лимита — компьютеры показывают его гостям */
  spentNow(): Array<{ pcId: number; sessionId: string; minutes: number; sum: number }> {
    return this.db
      .all<SessionRow>(`SELECT * FROM sessions WHERE status IN ('active', 'paused') AND ends_at IS NULL`)
      .map((s) => ({ pcId: s.pc_id, sessionId: s.ext_id, ...this.spentOf(s) }));
  }

  /** Компьютер не подтвердил последнее состояние — прислать ещё раз. Пока он отвечает на старт, не мешаем: решит startSession */
  resync(pcId: number): void {
    if (this.openSession(pcId)?.status !== 'starting') void this.sync(pcId);
  }

  /** Довести до компьютера текущее состояние. Не подтвердил — связь повторит (agents.ts) или он получит его при подключении */
  private sync(pcId: number): Promise<boolean> {
    if (this.held) {
      this.held.add(pcId);
      return Promise.resolve(false);
    }
    try {
      return this.link.push(pcId, this.stateFor(pcId));
    } catch {
      return Promise.resolve(false);
    }
  }

  /**
   * Посадить гостя. lend — столько дать гостю в долг (постоплата): долг возникает вместе с сессией, а не до неё. Время пойдёт только после того, как компьютер подтвердит снятие блокировки:
   * нет связи или компьютер молчит — сессии нет и деньги не приняты.
   */
  async startSession(i: { pcId: number; guestName?: string; guestId?: number; purchase?: Purchase; payment?: Payment; operator?: string; bookingId?: number; ignoreBooking?: boolean; lend?: number }): Promise<SessionView> {
    this.license.assertCanSell();
    const check = () => {
      const pc = this.pcRow(i.pcId);
      if (pc.service) throw new HallError('PC_SERVICE', `«${pc.name}» на обслуживании`);
      if (this.openSession(pc.id)) throw new HallError('PC_BUSY', `«${pc.name}» уже занят`);
      return { pc, arriving: this.checkReservation(pc, { bookingId: i.bookingId, guestId: i.guestId, override: i.ignoreBooking }) };
    };
    let { pc, arriving } = check();
    if (!this.link.isOnline(pc.id)) {
      // Компьютер выключен, а его MAC известен: включаем по сети и ждём подключения (продажа времени не должна упираться в «подойдите и нажмите кнопку»)
      if (!pc.mac || !(await this.wakeAndWait(pc, i.operator))) throw new HallError('PC_OFFLINE', `«${pc.name}» не на связи${pc.mac ? ' — включить по сети не получилось' : ''}`);
      // Пока компьютер включался (до полутора минут), его могли занять, забронировать, поставить на обслуживание или сменить зону
      ({ pc, arriving } = check());
    }
    const guest = i.guestId ? this.guests.get(i.guestId) : null;
    if (guest) this.checkGuestFree(guest);
    const lend = i.lend ?? 0;
    this.checkPayment(i.payment, guest && { ...guest, balance: guest.balance + lend });
    // Наличные, карта и сессия без лимита идут через кассу смены. Время, целиком оплаченное с баланса, — нет:
    // гость может сесть сам, когда кассир смену ещё не открыл
    const currentShift = () => (drawerOf(i.payment) > 0 || !i.purchase ? this.requireShift() : this.openShiftRow());
    currentShift();
    const tariff = this.tariffFor(pc.zone, guest?.id);
    const now = this.now();
    const block = i.purchase ? this.quote(pc.zone, i.purchase, now, guest?.id) : null;
    const paid = sumOf(i.payment);
    if (block && paid !== block.amount) throw new HallError('PAYMENT_MISMATCH', `Оплата ${paid} не равна сумме ${block.amount}`);
    if (!block && paid !== 0) throw new HallError('PAYMENT_MISMATCH', 'Без лимита оплата принимается при завершении');

    const mode: SessionMode = i.purchase?.mode ?? 'unlimited';
    const endsAt = block ? now + block.minutes * MINUTE : null;
    let id: number;
    try {
      id = this.db.run(
        `INSERT INTO sessions (ext_id, pc_id, pc_name, zone, guest_name, guest_id, mode, status, tariff, started_at, ends_at, planned_minutes, operator)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'starting', ?, ?, ?, ?, ?)`,
        randomUUID(), pc.id, pc.name, pc.zone, (i.guestName?.trim() || guest?.name || '').slice(0, 80), guest?.id ?? null, mode, JSON.stringify(tariff), now, endsAt, block?.minutes ?? null, i.operator ?? '',
      ).id;
    } catch {
      // Два администратора нажали «старт» одновременно: на одном компьютере или для одного гостя
      if (guest) this.checkGuestFree(guest);
      throw new HallError('PC_BUSY', `«${pc.name}» уже занят`);
    }

    const cancel = () => {
      this.db.run(`UPDATE sessions SET status = 'cancelled', ended_at = started_at WHERE id = ?`, id);
      void this.sync(pc.id);
    };
    try {
      const confirmed = await this.link.push(pc.id, this.stateOf(pc, { ...this.sessionRow(id), status: 'active' }));
      if (!confirmed) throw new HallError('PC_NO_ANSWER', `«${pc.name}» не ответил — время не запущено, деньги не приняты`);
      this.db.tx(() => {
        // Смену могли сдать, пока компьютер отвечал: деньги — только в ту, что открыта сейчас
        const shift = currentShift();
        this.db.run(
          `UPDATE sessions SET status = 'active', shift_id = ?, paid = ?, cash = ?, card = ?, other = ?, balance = ? WHERE id = ?`,
          shift?.id ?? null, block?.amount ?? 0, i.payment?.cash ?? 0, i.payment?.card ?? 0, i.payment?.other ?? 0, i.payment?.balance ?? 0, id,
        );
        this.db.run('INSERT INTO session_segments (session_id, from_ms) VALUES (?, ?)', id, now);
        if (block && i.purchase) this.addBlock(id, i.purchase.mode, block, i.payment, now);
        if (shift) this.takeMoney(shift.id, id, i.payment, i.operator, now);
        if (guest && lend > 0) {
          this.guests.lend(guest.id, lend, { operator: i.operator, at: now });
          this.log('guest.lend', { pcId: pc.id, operator: i.operator, data: { guest: guest.name, amount: lend, debt: this.guests.get(guest.id).debt } });
        }
        if (guest && i.payment?.balance) this.spend(guest.id, id, i.payment.balance, { shiftId: shift?.id, operator: i.operator, note: pc.name, at: now });
        this.log('session.start', { pcId: pc.id, sessionId: id, operator: i.operator, data: { mode, minutes: block?.minutes ?? null, amount: block?.amount ?? 0 } });
        // Гость пришёл по брони — бронь закрывается
        if (arriving !== null) this.bookings.arrive(arriving);
      });
    } catch (err) {
      // Не ответил, сдали смену, потратили баланс гостя, любой сбой — сессии нет, компьютер снова закрыт и свободен
      cancel();
      throw err;
    }
    // Пока компьютер отвечал, ему могло уйти состояние без этой ещё не начатой сессии (сменились цены) — и экран закрылся
    void this.sync(pc.id);
    return this.session(id);
  }

  /**
   * Списать с баланса гостя за время. Бонус уходит первым: деньги, которые гость положил сам, остаются
   * на балансе дольше и их можно забрать. Сколько ушло бонусом — запоминается в сессии (для возврата).
   */
  private spend(guestId: number, sessionId: number, amount: number, d: { shiftId?: number | null; operator?: string; note?: string; at?: number }): void {
    const bonus = Math.min(this.guests.get(guestId).bonus, amount);
    this.guests.move(guestId, 'spend', -amount, { ...d, sessionId, bonus: -bonus });
    if (bonus > 0) this.db.run('UPDATE sessions SET bonus = bonus + ? WHERE id = ?', bonus, sessionId);
  }

  /** Оплата — целые неотрицательные части; с баланса — только у гостя с аккаунтом и не больше, чем на балансе */
  private checkPayment(p: Payment | undefined, guest: GuestView | null): void {
    for (const m of PARTS) {
      const v = p?.[m] ?? 0;
      if (!Number.isInteger(v) || v < 0) throw new HallError('VALIDATION', 'Оплата — целые неотрицательные суммы');
    }
    const fromBalance = p?.balance ?? 0;
    if (fromBalance > 0 && !guest) throw new HallError('VALIDATION', 'С баланса платит только гость с аккаунтом');
    if (guest && fromBalance > guest.balance) throw new HallError('NO_BALANCE', `На балансе ${guest.balance} сум — не хватает ${fromBalance - guest.balance}`);
  }

  private guestSession(guestId: number): SessionRow | undefined {
    return this.db.get<SessionRow>(`SELECT * FROM sessions WHERE guest_id = ? AND status IN ('starting', 'active', 'paused')`, guestId);
  }

  /** Один аккаунт — одна идущая сессия */
  private checkGuestFree(guest: GuestView): void {
    if (!guest.active) throw new HallError('GUEST_OFF', `Аккаунт гостя «${guest.name}» закрыт`);
    const s = this.guestSession(guest.id);
    if (s) throw new HallError('GUEST_BUSY', `«${guest.name}» уже играет за «${s.pc_name}»`);
  }

  private addBlock(sessionId: number, kind: Purchase['mode'], block: { minutes: number; amount: number; title: string }, payment: Payment | undefined, at: number): void {
    this.db.run(
      'INSERT INTO session_blocks (session_id, kind, title, minutes, amount, cash, card, other, balance, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      sessionId, kind, block.title, block.minutes, block.amount, payment?.cash ?? 0, payment?.card ?? 0, payment?.other ?? 0, payment?.balance ?? 0, at,
    );
  }

  /** Продлить купленное время. Цена — по тарифу того времени суток, когда добавленные минуты будут сыграны */
  async extendSession(id: number, i: { purchase: Purchase; payment?: Payment; operator?: string }): Promise<SessionView> {
    const s = this.running(id);
    if (s.ends_at === null) throw new HallError('UNLIMITED', 'Сессия без лимита — продлевать нечего');
    const guest = s.guest_id ? this.guests.get(s.guest_id) : null;
    this.checkPayment(i.payment, guest);
    const shift = drawerOf(i.payment) > 0 ? this.requireShift() : this.openShiftRow();
    const now = this.now();
    const block = this.quote(s.zone, i.purchase, this.extendFrom(s, now), s.guest_id);
    if (sumOf(i.payment) !== block.amount) throw new HallError('PAYMENT_MISMATCH', `Оплата ${sumOf(i.payment)} не равна сумме ${block.amount}`);
    if ((s.planned_minutes ?? 0) + block.minutes > MAX_MINUTES) throw new HallError('VALIDATION', 'Сессия — не длиннее 3 суток');
    this.db.tx(() => {
      this.db.run(
        'UPDATE sessions SET ends_at = ends_at + ?, planned_minutes = planned_minutes + ?, paid = paid + ?, cash = cash + ?, card = card + ?, other = other + ?, balance = balance + ? WHERE id = ?',
        block.minutes * MINUTE, block.minutes, block.amount, i.payment?.cash ?? 0, i.payment?.card ?? 0, i.payment?.other ?? 0, i.payment?.balance ?? 0, id,
      );
      this.addBlock(id, i.purchase.mode, block, i.payment, now);
      if (shift) this.takeMoney(shift.id, id, i.payment, i.operator, now);
      if (guest && i.payment?.balance) this.spend(guest.id, id, i.payment.balance, { shiftId: shift?.id, operator: i.operator, note: `Продление, ${s.pc_name}`, at: now });
      this.log('session.extend', { pcId: s.pc_id, sessionId: id, operator: i.operator, data: { minutes: block.minutes, amount: block.amount } });
    });
    await this.sync(s.pc_id);
    return this.session(id);
  }

  /** С какого момента пойдут добавленные минуты: с конца купленного. На паузе конец сдвинется на длину паузы */
  private extendFrom(s: SessionRow, now: number): number {
    const end = s.ends_at ?? now;
    return Math.max(s.paused_at !== null ? end + (now - s.paused_at) : end, now);
  }

  /** Сколько минут и денег в продлении — касса показывает это до оплаты */
  quoteExtend(id: number, purchase: Purchase): { minutes: number; amount: number; title: string } {
    const s = this.running(id);
    if (s.ends_at === null) throw new HallError('UNLIMITED', 'Сессия без лимита — продлевать нечего');
    return this.quote(s.zone, purchase, this.extendFrom(s, this.now()), s.guest_id);
  }

  /** Пауза: время стоит, экран закрыт */
  /**
   * Пауза. at — с какого момента (по умолчанию сейчас): при отключении света — с момента, когда компьютер
   * пропал со связи, чтобы гость не потерял минуты, пока кассир заметил. Не раньше начала текущего отрезка.
   */
  async pauseSession(id: number, operator = '', at?: number): Promise<SessionView> {
    const s = this.running(id);
    if (s.status === 'paused') return this.view(s);
    const now = this.now();
    const segStart = this.db.get<{ from_ms: number }>('SELECT from_ms FROM session_segments WHERE session_id = ? AND to_ms IS NULL', id)?.from_ms ?? now;
    const from = Math.min(now, Math.max(at ?? now, segStart));
    this.db.tx(() => {
      this.db.run(`UPDATE sessions SET status = 'paused', paused_at = ? WHERE id = ?`, from, id);
      this.db.run('UPDATE session_segments SET to_ms = ? WHERE session_id = ? AND to_ms IS NULL', from, id);
      this.log('session.pause', { pcId: s.pc_id, sessionId: id, operator, data: from < now ? { from, backMinutes: Math.round((now - from) / 60_000) } : undefined });
    });
    await this.sync(s.pc_id);
    return this.session(id);
  }

  /**
   * Компьютеры с идущим временем, которых нет на связи, — кандидаты на паузу при отключении света.
   * since — когда компьютер пропал (null — касса не знает: например, сама перезапускалась).
   */
  offlineSessions(): Array<{ sessionId: number; pcId: number; pcName: string; guestName: string; since: number | null }> {
    const now = this.now();
    return this.db
      .all<SessionRow>(`SELECT * FROM sessions WHERE status = 'active' ORDER BY pc_name`)
      .filter((s) => !this.link.isOnline(s.pc_id) && (s.ends_at === null || s.ends_at > now))
      .map((s) => ({ sessionId: s.id, pcId: s.pc_id, pcName: s.pc_name, guestName: s.guest_name, since: this.link.lostAt?.(s.pc_id) ?? null }));
  }

  /**
   * «Пауза всем, кто пропал со связи» — для отключения света. Пауза — с момента, когда компьютер пропал;
   * время, которое к тому моменту уже вышло, не возвращается. Автоматически касса паузу не ставит:
   * гость мог выдернуть кабель и играть дальше — решает кассир. ids — только эти сессии (из списка, что видел кассир).
   */
  async pauseOffline(i: { ids?: number[]; operator: string }): Promise<{ paused: number; sessions: SessionView[] }> {
    const list = this.offlineSessions().filter((x) => !i.ids || i.ids.includes(x.sessionId));
    const out: SessionView[] = [];
    for (const x of list) {
      const s = this.sessionRow(x.sessionId);
      // Пока паузили остальных, эту завершили — не повод бросить оставшихся
      if (s.status !== 'active') continue;
      // Время вышло ещё до отключения — паузить нечего
      if (x.since !== null && s.ends_at !== null && s.ends_at <= x.since) continue;
      out.push(await this.pauseSession(x.sessionId, i.operator, x.since ?? undefined));
    }
    if (out.length) this.log('sessions.pause_offline', { operator: i.operator, data: { count: out.length, pcs: out.map((v) => v.pcName) } });
    return { paused: out.length, sessions: out };
  }

  /** Продолжить после паузы: конец сдвигается на длину паузы */
  async resumeSession(id: number, operator = ''): Promise<SessionView> {
    const s = this.running(id);
    if (s.status !== 'paused' || s.paused_at === null) return this.view(s);
    const now = this.now();
    this.db.tx(() => {
      this.db.run(`UPDATE sessions SET status = 'active', paused_at = NULL, ends_at = CASE WHEN ends_at IS NULL THEN NULL ELSE ends_at + ? END WHERE id = ?`, now - s.paused_at!, id);
      this.db.run('INSERT INTO session_segments (session_id, from_ms) VALUES (?, ?)', id, now);
      this.log('session.resume', { pcId: s.pc_id, sessionId: id, operator });
    });
    await this.sync(s.pc_id);
    return this.session(id);
  }

  /** Пересадить на другой компьютер той же зоны: время и деньги остаются как были */
  async moveSession(id: number, toPcId: number, operator = '', ignoreBooking = false): Promise<SessionView> {
    const s = this.running(id);
    const to = this.pcRow(toPcId);
    if (to.id === s.pc_id) return this.view(s);
    if (to.zone !== s.zone) throw new HallError('WRONG_ZONE', 'Пересадка — в пределах одной зоны. В другую зону: завершите сессию и начните новую');
    if (to.service) throw new HallError('PC_SERVICE', `«${to.name}» на обслуживании`);
    if (this.openSession(to.id)) throw new HallError('PC_BUSY', `«${to.name}» уже занят`);
    const arriving = this.checkReservation(to, { guestId: s.guest_id ?? undefined, override: ignoreBooking });
    if (!this.link.isOnline(to.id)) throw new HallError('PC_OFFLINE', `«${to.name}» не на связи`);
    this.db.tx(() => {
      if (arriving !== null) this.bookings.arrive(arriving);
      this.db.run('UPDATE sessions SET pc_id = ?, pc_name = ? WHERE id = ?', to.id, to.name, id);
      this.log('session.move', { pcId: to.id, sessionId: id, operator, data: { from: s.pc_id } });
    });
    await Promise.all([this.sync(to.id), this.sync(s.pc_id)]);
    return this.session(id);
  }

  /**
   * Завершить. Купленное время сыграно не целиком — берётся сыгранное по тарифу (не дороже купленного),
   * разница возвращается: сначала способом refundTo, потом остальными. Оплаченное с баланса возвращается
   * на баланс. refundTo = 'balance' — весь возврат гостю на баланс: наличные остаются в кассе.
   * Без лимита — оплата сейчас.
   */
  async stopSession(id: number, i: { payment?: Payment; refundTo?: Part; operator?: string } = {}): Promise<SessionView> {
    const s = this.running(id);
    const now = this.now();
    const { until, charge, limited } = this.settle(s, now);
    const guest = s.guest_id ? this.guests.get(s.guest_id) : null;
    const toBalance = i.refundTo === 'balance';
    if (toBalance && !guest) throw new HallError('VALIDATION', 'Вернуть на баланс можно только гостю с аккаунтом');

    const parts: Record<Part, number> = { cash: s.cash, card: s.card, other: s.other, balance: s.balance };
    const back: Record<Part, number> = { cash: 0, card: 0, other: 0, balance: 0 };
    let refund = 0;
    if (limited) {
      refund = s.paid - charge;
      let left = refund;
      const order: Part[] = toBalance ? ['balance', ...METHODS] : [...(i.refundTo ? [i.refundTo] : []), ...METHODS, 'balance'];
      for (const m of order.filter((x, k, a) => a.indexOf(x) === k)) {
        const take = Math.min(left, parts[m]);
        parts[m] -= take;
        left -= take;
        back[m] = take;
      }
    } else {
      this.checkPayment(i.payment, guest);
      if (sumOf(i.payment) !== charge) throw new HallError('PAYMENT_MISMATCH', `Оплата ${sumOf(i.payment)} не равна сумме ${charge}`);
      for (const m of PARTS) parts[m] = i.payment?.[m] ?? 0;
    }
    // Что из этого идёт через кассу: возврат наличными или картой и оплата «без лимита» не с баланса.
    // Только тогда нужна открытая смена — гость, игравший с баланса, уйдёт и без неё
    const backDrawer = back.cash + back.card + back.other;
    const viaDrawer = limited ? (toBalance ? 0 : backDrawer) : drawerOf(i.payment);
    const shift = viaDrawer > 0 ? this.requireShift() : this.openShiftRow();

    this.db.tx(() => {
      this.db.run('UPDATE session_segments SET to_ms = ? WHERE session_id = ? AND to_ms IS NULL', until, id);
      const ref = { sessionId: id, shiftId: shift?.id, operator: i.operator, at: now };
      if (limited) {
        if (!toBalance && shift) this.takeMoney(shift.id, id, back, i.operator, now, 'refund');
        if (guest && back.balance > 0) {
          // Бонус тратится первым — значит, несыгранное сначала возвращается деньгами, потом бонусом
          const backBonus = back.balance - Math.min(back.balance, s.balance - s.bonus);
          this.guests.move(guest.id, 'return', back.balance, { ...ref, bonus: backBonus, note: s.pc_name });
          if (backBonus > 0) this.db.run('UPDATE sessions SET bonus = bonus - ? WHERE id = ?', backBonus, id);
        }
        // Наличные остаются в кассе, но теперь лежат на балансе гостя: для учёта это пополнение
        if (guest && toBalance && backDrawer > 0) this.guests.move(guest.id, 'topup', backDrawer, { ...ref, cash: back.cash, card: back.card, other: back.other, note: `Остаток сессии, ${s.pc_name}` });
      } else {
        if (shift) this.takeMoney(shift.id, id, i.payment, i.operator, now);
        if (guest && parts.balance > 0) this.spend(guest.id, id, parts.balance, { shiftId: shift?.id, operator: i.operator, note: s.pc_name, at: now });
      }
      this.db.run(
        `UPDATE sessions SET status = 'done', ended_at = ?, paused_at = NULL, charge = ?, refund = ?, cash = ?, card = ?, other = ?, balance = ?, balance_after = ? WHERE id = ?`,
        until, charge, refund, parts.cash, parts.card, parts.other, parts.balance, guest ? this.guests.get(guest.id).balance : null, id,
      );
      this.log('session.stop', { pcId: s.pc_id, sessionId: id, operator: i.operator, data: { charge, refund } });
      if (guest) this.settleGuestDebt(guest.id, i.operator);
    });
    await this.sync(s.pc_id);
    return this.session(id);
  }

  /**
   * Раз в секунду: купленное время вышло — сессия закрывается по времени окончания, компьютер блокируется.
   * Программа на ПК блокируется и сама (время окончания она знает) — это страховка и запись в базу.
   */
  tick(): SessionView[] {
    const now = this.now();
    guard('license', () => this.license.touch());
    guard('links', () => this.links.alive());
    guard('call', () => this.clearComing());
    guard('bookings', () => this.tickBookings());
    const due = this.db.all<SessionRow>(`SELECT * FROM sessions WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at <= ?`, now);
    const out: SessionView[] = [];
    for (const s of due) guard('session', () => {
      this.db.tx(() => {
        this.db.run('UPDATE session_segments SET to_ms = ? WHERE session_id = ? AND to_ms IS NULL', s.ends_at, s.id);
        this.db.run(`UPDATE sessions SET status = 'done', ended_at = ends_at, charge = paid, balance_after = (SELECT balance FROM guests WHERE id = sessions.guest_id) WHERE id = ?`, s.id);
        this.log('session.expire', { pcId: s.pc_id, sessionId: s.id });
        if (s.guest_id) this.settleGuestDebt(s.guest_id);
      });
      void this.sync(s.pc_id);
      out.push(this.session(s.id));
    });
    return out;
  }

  /** Сколько взять, если завершить сейчас: на паузе игра закончилась в момент паузы */
  private settle(s: SessionRow, now: number): { until: number; charge: number; limited: boolean } {
    const until = s.paused_at ?? now;
    const segments = this.segments(s.id).map((x) => ({ from: x.from, to: x.to ?? until }));
    const tariff = JSON.parse(s.tariff) as Tariff;
    const limited = s.ends_at !== null;
    // Снятые штрафом минуты гостю не возвращаются: они считаются сыгранными сразу после его игры
    const planned = s.planned_minutes ?? 0;
    const bought = limited ? this.db.get<{ n: number }>('SELECT COALESCE(SUM(minutes), 0) AS n FROM session_blocks WHERE session_id = ?', s.id)!.n : 0;
    const fined = Math.max(0, bought - planned);
    if (fined > 0) segments.push({ from: until, to: until + fined * MINUTE });
    const charge = chargeFor({ paid: limited ? s.paid : null, plannedMinutes: limited ? planned + fined : null, tariff, segments, now: until, tzOffsetMin: this.tzOffsetMin });
    return { until, charge, limited };
  }

  /** Что будет при завершении прямо сейчас — касса показывает это до нажатия «Завершить» */
  previewStop(id: number): { charge: number; refund: number; toPay: number; playedMinutes: number } {
    const s = this.running(id);
    const { until, charge, limited } = this.settle(s, this.now());
    const played = playedMinutes(this.segments(id).map((x) => ({ from: x.from, to: x.to ?? until })), until);
    return { charge, refund: limited ? s.paid - charge : 0, toPay: limited ? 0 : charge, playedMinutes: played };
  }

  /** Записать движение денег в кассу смены: продажа — плюс, возврат — минус */
  private takeMoney(shiftId: number, sessionId: number, p: Payment | undefined, operator: string | undefined, at: number, kind: 'sale' | 'refund' = 'sale'): void {
    for (const m of METHODS) {
      const v = p?.[m] ?? 0;
      if (v > 0) this.db.run('INSERT INTO money (at, shift_id, session_id, kind, method, amount, operator) VALUES (?, ?, ?, ?, ?, ?, ?)', at, shiftId, sessionId, kind, m, kind === 'refund' ? -v : v, operator ?? '');
    }
  }

  /** Завершённые сессии — новые сверху */
  closedSessions(limit = 50, shiftId?: number): SessionView[] {
    const rows = shiftId
      ? this.db.all<SessionRow>(`SELECT * FROM sessions WHERE status = 'done' AND shift_id = ? ORDER BY ended_at DESC, id DESC LIMIT ?`, shiftId, limit)
      : this.db.all<SessionRow>(`SELECT * FROM sessions WHERE status = 'done' ORDER BY ended_at DESC, id DESC LIMIT ?`, limit);
    return rows.map((r) => this.view(r));
  }

  /* ============================== Очередь в облако ============================== */

  /** Завершённые сессии, которые сайт ещё не получил, — старые первыми */
  uploadQueue(limit = 200): UploadSession[] {
    const rows = this.db.all<SessionRow & { pc_ext_id: string; operator: string; guest_ext: string | null; guest_phone: string | null }>(
      `SELECT s.*, p.ext_id AS pc_ext_id, g.ext_id AS guest_ext, g.phone AS guest_phone
       FROM sessions s JOIN pcs p ON p.id = s.pc_id LEFT JOIN guests g ON g.id = s.guest_id
       WHERE s.status = 'done' AND s.synced_at IS NULL AND s.sync_error IS NULL ORDER BY s.id LIMIT ?`,
      limit,
    );
    return rows.map((s) => ({
      extId: s.ext_id,
      pcExtId: s.pc_ext_id,
      pcName: s.pc_name,
      startedAt: new Date(s.started_at).toISOString(),
      endedAt: new Date(s.ended_at ?? s.started_at).toISOString(),
      minutes: playedMinutes(this.segments(s.id), s.ended_at ?? s.started_at),
      // Сайт сверяет: сумма сессии = наличные + карта + прочее + баланс
      amount: s.cash + s.card + s.other + s.balance,
      cash: s.cash,
      card: s.card,
      other: s.other,
      customerName: s.guest_name,
      operator: s.operator,
      tariff: s.mode === 'unlimited' ? `${s.zone} · без лимита`.replace(/^ · /, '') : s.zone,
      balance: s.balance,
      ...(s.guest_ext ? { guestExtId: s.guest_ext, ...(s.balance_after !== null ? { balanceAfter: s.balance_after } : {}), ...(s.guest_phone ? { customerPhone: s.guest_phone } : {}) } : {}),
    }));
  }

  /** Сайт принял эти сессии (или они у него уже были) */
  markUploaded(extIds: string[]): void {
    const now = this.now();
    this.db.tx(() => {
      for (const extId of extIds) this.db.run('UPDATE sessions SET synced_at = ?, sync_error = NULL WHERE ext_id = ?', now, extId);
    });
  }

  /** Сайт отклонил сессию: она остаётся в кассе с причиной и сама повторно не отправляется */
  markRejected(extId: string, error: string): void {
    this.db.run('UPDATE sessions SET sync_error = ? WHERE ext_id = ? AND synced_at IS NULL', error.slice(0, 200) || 'Отклонено', extId);
  }

  uploadCounts(): { pending: number; rejected: number } {
    const r = this.db.get<{ pending: number; rejected: number }>(
      `SELECT COALESCE(SUM(sync_error IS NULL), 0) AS pending, COALESCE(SUM(sync_error IS NOT NULL), 0) AS rejected
       FROM sessions WHERE status = 'done' AND synced_at IS NULL`,
    );
    const z = this.db.get<{ pending: number; rejected: number }>(
      `SELECT COALESCE(SUM(sync_error IS NULL), 0) AS pending, COALESCE(SUM(sync_error IS NOT NULL), 0) AS rejected
       FROM shifts WHERE status = 'closed' AND synced_at IS NULL`,
    );
    return { pending: (r?.pending ?? 0) + (z?.pending ?? 0), rejected: (r?.rejected ?? 0) + (z?.rejected ?? 0) };
  }

  rejectedUploads(limit = 50): Array<{ id: number; pcName: string; endedAt: number | null; charge: number; error: string }> {
    return this.db
      .all<{ id: number; pc_name: string; ended_at: number | null; charge: number | null; sync_error: string }>(
        `SELECT id, pc_name, ended_at, charge, sync_error FROM sessions WHERE status = 'done' AND synced_at IS NULL AND sync_error IS NOT NULL ORDER BY id DESC LIMIT ?`,
        limit,
      )
      .map((r) => ({ id: r.id, pcName: r.pc_name, endedAt: r.ended_at, charge: r.charge ?? 0, error: r.sync_error }));
  }

  /** Отклонённые сессии снова встают в очередь — после того как причину устранили */
  retryRejected(): number {
    return (
      this.db.run(`UPDATE sessions SET sync_error = NULL WHERE status = 'done' AND synced_at IS NULL AND sync_error IS NOT NULL`).changes +
      this.db.run(`UPDATE shifts SET sync_error = NULL WHERE synced_at IS NULL AND sync_error IS NOT NULL`).changes
    );
  }

  /* ============================== Гости с балансом ============================== */

  /* ---------- Реферальная программа ---------- */

  get referralRules(): ReferralRules {
    const raw = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'referralRules'`)?.value;
    return { ...DEFAULT_REFERRAL_RULES, ...(raw ? (JSON.parse(raw) as Partial<ReferralRules>) : {}) };
  }

  setReferralRules(p: Partial<ReferralRules>, operator = ''): ReferralRules {
    const next = { ...this.referralRules, ...p };
    const ok = [next.inviterBonus, next.friendBonus, next.minTopup].every((v) => Number.isInteger(v) && v >= 0 && v <= 10_000_000);
    if (!ok) throw new HallError('VALIDATION', 'Суммы — целое число сумов, не больше 10 000 000');
    this.db.run(`INSERT INTO settings (key, value) VALUES ('referralRules', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(next));
    this.log('referral.rules', { operator, data: next });
    return next;
  }

  /** Завести гостя: не нашёлся пригласивший — не заводится и гость, иначе повтор создал бы второго */
  addGuest(p: Parameters<Guests['add']>[0] & { referrer?: string }, operator = ''): GuestView {
    const { referrer, ...rest } = p;
    return this.db.tx(() => {
      const g = this.guests.add(rest);
      if (referrer) this.setReferrerByText(g.id, referrer, operator);
      this.log('guest.add', { operator, data: { guest: g.name } });
      return g;
    });
  }

  /** Правка карточки: всё или ничего, вместе с журналом — сменить ПИН без следа нельзя */
  editGuest(id: number, p: Parameters<Guests['update']>[1] & { referrer?: string; creditLimit?: number }, operator = ''): GuestView {
    const { referrer, creditLimit, ...rest } = p;
    return this.db.tx(() => {
      const g = this.guests.update(id, rest);
      if (creditLimit !== undefined) {
        this.guests.setCreditLimit(id, creditLimit);
        this.log('guest.credit_limit', { operator, data: { guest: g.name, limit: creditLimit } });
      }
      if (referrer !== undefined) this.setReferrerByText(id, referrer, operator);
      // Смена ПИН и закрытие аккаунта — в журнал: баланс гостя — это деньги
      if (rest.pin !== undefined || rest.active !== undefined || rest.login !== undefined) this.log('guest.access', { operator, data: { guest: g.name, pin: rest.pin !== undefined, active: g.active } });
      return this.guests.get(id);
    });
  }

  /** Кассир назвал, кто привёл гостя: логин или телефон; пусто — убрать */
  setReferrerByText(guestId: number, text: string, operator = ''): void {
    const t = text.trim();
    if (!t) {
      this.guests.setReferrer(guestId, null);
      return;
    }
    const ref = this.guests.findByLoginOrPhone(t);
    if (!ref) throw new HallError('NOT_FOUND', `Гость с логином или телефоном «${t}» не найден`);
    this.guests.setReferrer(guestId, ref.id);
    this.log('guest.referrer', { operator, data: { guest: this.guests.get(guestId).name, referrer: ref.name } });
  }

  /**
   * Первое пополнение друга, назвавшего пригласившего: бонусы получают оба — подаренное время, деньгами не выдаётся.
   * Вызывается внутри транзакции пополнения. amount — деньги, которые гость внёс.
   */
  private payReferral(friendId: number, amount: number, at: number): void {
    const rules = this.referralRules;
    if (rules.inviterBonus <= 0 && rules.friendBonus <= 0) return;
    const { referrerId, paid } = this.guests.referralOf(friendId);
    if (referrerId === null || paid || amount < rules.minTopup) return;
    const friend = this.guests.get(friendId);
    const inviter = this.guests.get(referrerId);
    this.guests.markReferralPaid(friendId);
    // Закрытому аккаунту бонус не начисляется; другу — начисляется всегда
    if (rules.inviterBonus > 0 && inviter.active) {
      this.guests.move(inviter.id, 'topup', rules.inviterBonus, { bonus: rules.inviterBonus, note: `Бонус за друга: ${friend.name}`, at, quiet: true });
    }
    if (rules.friendBonus > 0) {
      this.guests.move(friendId, 'topup', rules.friendBonus, { bonus: rules.friendBonus, note: `Бонус за друга: пригласил ${inviter.name}`, at, quiet: true });
    }
    this.log('guest.referral', { data: { friend: friend.name, inviter: inviter.name, inviterBonus: inviter.active ? rules.inviterBonus : 0, friendBonus: rules.friendBonus } });
  }

  /* ---------- Скидки по накопленным тратам ---------- */

  get discountRules(): DiscountRules {
    const raw = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'discountRules'`)?.value;
    return { ...DEFAULT_DISCOUNT_RULES, ...(raw ? (JSON.parse(raw) as Partial<DiscountRules>) : {}) };
  }

  setDiscountRules(p: Partial<DiscountRules>, operator = ''): DiscountRules {
    const next = { ...this.discountRules, ...p };
    const ok = next.tiers.length <= 8 && next.tiers.every((t) => Number.isInteger(t.from) && t.from >= 1 && Number.isInteger(t.percent) && t.percent >= 1 && t.percent <= 50);
    if (!ok || new Set(next.tiers.map((t) => t.from)).size !== next.tiers.length) throw new HallError('VALIDATION', 'Скидки: потрачено — больше нуля и без повторов, процент — от 1 до 50, не больше восьми ступеней');
    next.tiers = [...next.tiers].sort((a, b) => a.from - b.from).map((t) => ({ from: t.from, percent: t.percent }));
    this.db.run(`INSERT INTO settings (key, value) VALUES ('discountRules', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(next));
    this.log('discount.rules', { operator, data: { tiers: next.tiers, packages: next.packages, since: next.since } });
    return next;
  }

  /** Сколько гость потратил на время (завершённые сессии) с даты правил скидок */
  spentBy(guestId: number): number {
    const since = this.discountRules.since ?? 0;
    return this.db.get<{ n: number }>(`SELECT COALESCE(SUM(charge), 0) AS n FROM sessions WHERE guest_id = ? AND status = 'done' AND started_at >= ?`, guestId, since)?.n ?? 0;
  }

  /** Скидка гостя сейчас, %: по самой высокой ступени, до которой он дотратил */
  discountFor(guestId: number | null | undefined): number {
    if (!guestId) return 0;
    const tiers = this.discountRules.tiers;
    if (tiers.length === 0) return 0;
    const spent = this.spentBy(guestId);
    return tiers.filter((t) => spent >= t.from).reduce((best, t) => Math.max(best, t.percent), 0);
  }

  /** Скидка, спущенная на сколько-то сумов до следующей ступени: для карточки гостя */
  discountCard(guestId: number): { percent: number; spent: number; next: { from: number; percent: number } | null } {
    const spent = this.spentBy(guestId);
    return { percent: this.discountFor(guestId), spent, next: this.discountRules.tiers.find((t) => t.from > spent) ?? null };
  }

  /* ---------- Постоплата ---------- */

  /** Сколько минут на сессию гостю в долг: столько времени ему даётся за один вход (дальше — новый вход или пополнение) */
  private static readonly CREDIT_SESSION_MINUTES = 240;

  /**
   * Дать гостю в долг (постоплата): сумма уходит на баланс, долг растёт; после игры неиспользованное возвращается на баланс и
   * гасит долг. amount — не больше доступного кредита; без суммы — весь доступный.
   */
  lendToGuest(guestId: number, i: { amount?: number; operator: string }): GuestView {
    const guest = this.guests.get(guestId);
    const available = this.guests.availableCredit(guestId);
    const amount = i.amount ?? available;
    if (available <= 0) throw new HallError('CREDIT_LIMIT', guest.creditLimit > 0 ? 'Лимит долга исчерпан — гость сначала гасит долг' : 'Этому гостю не открыт долг (постоплата)');
    this.db.tx(() => {
      this.guests.lend(guestId, amount, { operator: i.operator, at: this.now() });
      this.log('guest.lend', { operator: i.operator, data: { guest: guest.name, amount, debt: guest.debt + amount } });
    });
    return this.guests.get(guestId);
  }

  /** После игры и пополнения: долг гасится из денег на балансе */
  private settleGuestDebt(guestId: number, operator = ''): void {
    const paid = this.guests.settleDebt(guestId, { operator, at: this.now() });
    if (paid > 0) this.log('guest.debt', { operator, data: { guest: this.guests.get(guestId).name, paid, left: this.guests.get(guestId).debt } });
  }

  /* ---------- Бронь компьютеров ---------- */

  get bookingRules(): BookingRules {
    const raw = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'bookingRules'`)?.value;
    return { ...DEFAULT_BOOKING_RULES, ...(raw ? (JSON.parse(raw) as Partial<BookingRules>) : {}) };
  }

  setBookingRules(p: Partial<BookingRules>, operator = ''): BookingRules {
    const next = { ...this.bookingRules, ...p };
    if (![next.holdBeforeMin, next.noShowMin].every((v) => Number.isInteger(v) && v >= 0 && v <= 240)) throw new HallError('VALIDATION', 'Минуты — целое число от 0 до 240');
    this.db.run(`INSERT INTO settings (key, value) VALUES ('bookingRules', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(next));
    this.log('booking.rules', { operator, data: next });
    this.syncAll();
    return next;
  }

  /** Забронировать компьютеры (список или зона с числом); экраны свободных компьютеров обновятся, когда подойдёт время */
  createBooking(i: Parameters<Bookings['create']>[0]): BookingView[] {
    const made = this.bookings.create(i);
    this.log('booking.add', { operator: i.operator, data: { guest: i.guestName, pcs: made.map((b) => b.pcName), from: made[0]?.from, to: made[0]?.to } });
    for (const b of made) void this.sync(b.pcId);
    return made;
  }

  cancelBooking(id: number, operator = ''): BookingView {
    const b = this.bookings.cancel(id);
    this.log('booking.cancel', { operator, data: { guest: b.guestName, pc: b.pcName } });
    void this.sync(b.pcId);
    return b;
  }

  /** Что держит компьютер и что на нём ближайшее — для карты зала */
  bookingOf(pcId: number): { hold: BookingView | null; next: BookingView | null } {
    return { hold: this.bookings.holdFor(pcId), next: this.bookings.nextFor(pcId) };
  }

  /**
   * Нельзя посадить чужого гостя на компьютер, который держит бронь. Своя бронь (по номеру или тот же аккаунт) пропускается и закрывается;
   * администратор может посадить в обход — тогда бронь остаётся, а предупреждение кассир подтверждает сам (override).
   */
  private checkReservation(pc: PcRow, who: { bookingId?: number; guestId?: number; override?: boolean }): number | null {
    const hold = this.bookings.holdFor(pc.id);
    if (!hold) return who.bookingId && this.bookings.get(who.bookingId).pcId === pc.id ? who.bookingId : null;
    if (who.bookingId === hold.id || (who.guestId && hold.guestId === who.guestId)) return hold.id;
    if (who.override) return null;
    throw new HallError('RESERVED', `«${pc.name}» забронирован с ${new Date(hold.from + this.tzOffsetMin * 60_000).toISOString().slice(11, 16)} на «${hold.guestName}»`);
  }

  /* ---------- Права кассира ---------- */

  get operatorRights(): OperatorRights {
    const raw = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'operatorRights'`)?.value;
    return { ...DEFAULT_OPERATOR_RIGHTS, ...(raw ? (JSON.parse(raw) as Partial<OperatorRights>) : {}) };
  }

  setOperatorRights(p: Partial<OperatorRights>, operator = ''): OperatorRights {
    const next = { ...this.operatorRights };
    for (const k of Object.keys(DEFAULT_OPERATOR_RIGHTS) as Array<keyof OperatorRights>) if (typeof p[k] === 'boolean') next[k] = p[k];
    this.db.run(`INSERT INTO settings (key, value) VALUES ('operatorRights', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(next));
    this.log('rights.set', { operator, data: next });
    return next;
  }

  /** Есть ли у сотрудника это право: администратор — всегда, кассир — как настроил владелец */
  can(role: 'admin' | 'operator', right: keyof OperatorRights): boolean {
    return role === 'admin' || this.operatorRights[right];
  }

  /** Выручка скрыта от кассира: деньги смены обнулены, наличные при сдаче он пересчитывает, не зная ожидаемой суммы */
  shiftFor(role: 'admin' | 'operator', v: ShiftView | null): ShiftView | null {
    if (!v || this.can(role, 'revenue')) return v;
    const zero = { sales: 0, refunds: 0, net: 0 };
    return { ...v, cash: zero, card: zero, other: zero, cashExpected: 0, collected: 0, collections: [], discrepancy: null, topups: 0, payouts: 0, fromBalance: 0, bonuses: 0, bar: { count: 0, total: 0 }, moneyHidden: true };
  }

  /** Бесплатное время (minutes > 0) или штраф (minutes < 0): сдвигает конец идущей сессии, деньги не двигает. Причина обязательна — идёт в журнал */
  async adjustSession(id: number, i: { minutes: number; reason: string; operator: string }): Promise<SessionView> {
    const s = this.running(id);
    const reason = i.reason.trim();
    if (!Number.isInteger(i.minutes) || i.minutes === 0 || Math.abs(i.minutes) > 240) throw new HallError('VALIDATION', 'Минуты — целое число от 1 до 240, со знаком минус для штрафа');
    if (!reason) throw new HallError('VALIDATION', 'Укажите причину — она запишется в журнал');
    if (s.ends_at === null) throw new HallError('UNLIMITED', 'У сессии без лимита нет конца — менять нечего');
    const now = this.now();
    // Сколько осталось: на паузе — до момента паузы
    const left = s.ends_at - (s.status === 'paused' && s.paused_at !== null ? s.paused_at : now);
    if (i.minutes < 0 && -i.minutes * MINUTE > left) throw new HallError('VALIDATION', `Осталось ${Math.floor(left / MINUTE)} мин — больше не снять`);
    if ((s.planned_minutes ?? 0) + i.minutes > MAX_MINUTES) throw new HallError('VALIDATION', 'Сессия — не длиннее 3 суток');
    this.db.tx(() => {
      this.db.run('UPDATE sessions SET ends_at = ends_at + ?, planned_minutes = planned_minutes + ? WHERE id = ?', i.minutes * MINUTE, i.minutes, id);
      this.log(i.minutes > 0 ? 'session.free' : 'session.fine', { pcId: s.pc_id, sessionId: id, operator: i.operator, data: { minutes: i.minutes, reason, guest: s.guest_name } });
    });
    await this.sync(s.pc_id);
    return this.session(id);
  }

  /* ---------- Правила гостей ---------- */

  /** Правила клуба для гостевых аккаунтов и экрана входа на ПК. Нули — «не действует» */
  get guestRules(): GuestRules {
    const raw = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'guestRules'`)?.value;
    return { ...DEFAULT_GUEST_RULES, ...(raw ? (JSON.parse(raw) as Partial<GuestRules>) : {}) };
  }

  setGuestRules(p: Partial<GuestRules>, operator = ''): GuestRules {
    const next = { ...this.guestRules, ...p };
    const int = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max;
    if (!int(next.minTopup, 0, 10_000_000) || !int(next.confirmTopup, 0, 100_000_000)) throw new HallError('VALIDATION', 'Суммы пополнения — целое число сумов');
    if (next.confirmTopup > 0 && next.confirmTopup < next.minTopup) throw new HallError('VALIDATION', 'Сумма для подтверждения не может быть меньше минимальной');
    if (!int(next.expireDays, 0, 3650)) throw new HallError('VALIDATION', 'Срок действия аккаунта — от 1 до 3650 дней, 0 — без срока');
    if (!int(next.loginIdleSec, 0, 3600)) throw new HallError('VALIDATION', 'Автовыход с экрана входа — до 3600 секунд, 0 — выключен');
    if (!int(next.monitorOffMin, 0, 720)) throw new HallError('VALIDATION', 'Гашение монитора — до 720 минут, 0 — выключено');
    next.rulesText = next.rulesText.replace(/\r\n/g, '\n').trim();
    if (next.rulesText.length > 4000) throw new HallError('VALIDATION', 'Правила клуба — не длиннее 4000 знаков');
    this.db.run(`INSERT INTO settings (key, value) VALUES ('guestRules', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(next));
    this.log('guest.rules', { operator, data: { ...next, rulesText: next.rulesText ? `${next.rulesText.length} знаков` : '' } });
    this.syncAll();
    return next;
  }

  /** Подпись действующей версии правил клуба: сменился текст — гости соглашаются заново; пусто — правил нет */
  get rulesHash(): string {
    const t = this.guestRules.rulesText;
    return t ? createHash('sha256').update(t).digest('hex').slice(0, 16) : '';
  }

  /** Минимальная сумма пополнения — для кассы и онлайн-пополнения */
  assertTopupAmount(amount: number): void {
    const min = this.guestRules.minTopup;
    if (min > 0 && amount < min) throw new HallError('TOPUP_MIN', `Минимальная сумма пополнения — ${min.toLocaleString('ru-RU').replace(/[\u00a0\u202f]/g, ' ')} сум`);
  }

  /** Правила бонуса за пополнение: «от такой-то суммы — столько-то процентов сверху» */
  bonusTiers(): BonusTier[] {
    const raw = this.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'bonusTiers'`)?.value;
    return raw ? (JSON.parse(raw) as BonusTier[]) : [];
  }

  setBonusTiers(tiers: BonusTier[], operator = ''): BonusTier[] {
    const ok = tiers.length <= 5 && tiers.every((t) => Number.isInteger(t.from) && t.from >= 1 && Number.isInteger(t.percent) && t.percent >= 1 && t.percent <= 100);
    if (!ok || new Set(tiers.map((t) => t.from)).size !== tiers.length) throw new HallError('VALIDATION', 'Бонус: сумма пополнения — больше нуля и без повторов, процент — от 1 до 100, не больше пяти ступеней');
    const sorted = [...tiers].sort((a, b) => a.from - b.from).map((t) => ({ from: t.from, percent: t.percent }));
    this.db.run(`INSERT INTO settings (key, value) VALUES ('bonusTiers', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(sorted));
    this.log('bonus.rules', { operator, data: { tiers: sorted } });
    return sorted;
  }

  /** Бонус за пополнение на amount: по самой высокой подходящей ступени, вниз до 100 сум */
  bonusFor(amount: number): number {
    return bonusOf(this.bonusTiers(), amount);
  }

  /** Список гостей и за каким компьютером каждый сейчас играет */
  guestList(q = '', limit = 100): Array<GuestView & { pcName: string | null }> {
    const playing = new Map(this.db.all<{ guest_id: number; pc_name: string }>(`SELECT guest_id, pc_name FROM sessions WHERE guest_id IS NOT NULL AND status IN ('active', 'paused')`).map((r) => [r.guest_id, r.pc_name]));
    return this.guests.list(q, limit).map((g) => ({ ...g, pcName: playing.get(g.id) ?? null }));
  }

  /** Карточка гостя: баланс, идущая сессия и последние движения */
  guestCard(id: number): { guest: GuestView; session: SessionView | null; ops: GuestOpView[]; referral: { referrer: { id: number; name: string } | null; paid: boolean; invited: number; paidFriends: number; earned: number }; discount: { percent: number; spent: number; next: { from: number; percent: number } | null } } {
    const guest = this.guests.get(id);
    const s = this.guestSession(id);
    return { guest, session: s && s.status !== 'starting' ? this.view(s) : null, ops: this.guests.ops(id), referral: this.guests.referralCard(id), discount: this.discountCard(id) };
  }

  /** Пополнение баланса на кассе: деньги — в кассу смены, сумма — на баланс */
  topUpGuest(guestId: number, i: { payment: Payment; operator?: string; note?: string; confirmed?: boolean }): GuestView {
    const guest = this.guests.get(guestId);
    if (!guest.active) throw new HallError('GUEST_OFF', `Аккаунт гостя «${guest.name}» закрыт`);
    this.checkPayment({ ...i.payment, balance: 0 }, null);
    const amount = drawerOf(i.payment);
    if (amount <= 0 || i.payment.balance) throw new HallError('VALIDATION', 'Укажите сумму пополнения — наличными или картой');
    this.assertTopupAmount(amount);
    // Крупная сумма — защита от лишнего нуля: кассир подтверждает её отдельно
    const big = this.guestRules.confirmTopup;
    if (big > 0 && amount >= big && !i.confirmed) throw new HallError('CONFIRM_LARGE', `Сумма ${amount.toLocaleString('ru-RU').replace(/[\u00a0\u202f]/g, ' ')} сум крупная — подтвердите пополнение`);
    const shift = this.requireShift();
    const now = this.now();
    // Бонус считает касса по правилам клуба — кассир его не вводит; с денег, которыми гость гасит долг, бонуса нет
    const bonus = this.bonusFor(Math.max(0, amount - guest.debt));
    this.db.tx(() => {
      const { opId } = this.guests.move(guestId, 'topup', amount + bonus, { bonus, cash: i.payment.cash, card: i.payment.card, other: i.payment.other, shiftId: shift.id, operator: i.operator, note: i.note, at: now });
      this.guestMoney(shift.id, opId, i.payment, i.operator, now, 'sale');
      this.log('guest.topup', { operator: i.operator, data: { guest: guest.name, amount, bonus } });
      this.payReferral(guestId, amount, now);
      this.settleGuestDebt(guestId, i.operator);
    });
    return this.guests.get(guestId);
  }

  /** Выдать гостю остаток баланса деньгами (весь или часть) */
  payOutGuest(guestId: number, i: { amount: number; method: Method; operator?: string; note?: string }): GuestView {
    const guest = this.guests.get(guestId);
    if (!Number.isInteger(i.amount) || i.amount <= 0) throw new HallError('VALIDATION', 'Укажите сумму выдачи');
    // Бонус — подаренное время, а не деньги: выдать можно только то, что гость положил сам
    const cashable = Math.max(0, guest.balance - guest.bonus - guest.debt);
    if (i.amount > cashable) {
      throw new HallError('NO_BALANCE', guest.bonus > 0 ? `Выдать можно до ${cashable} сум: бонус ${guest.bonus} сум деньгами не выдаётся` : `На балансе ${guest.balance} сум — выдать ${i.amount} нельзя`);
    }
    const burned = burnedBonus(guest.bonus, i.amount, cashable);
    const shift = this.requireShift();
    const now = this.now();
    const payment: Payment = { [i.method]: i.amount };
    this.db.tx(() => {
      const { opId } = this.guests.move(guestId, 'payout', -(i.amount + burned), { ...payment, bonus: -burned, shiftId: shift.id, operator: i.operator, note: i.note, at: now });
      this.guestMoney(shift.id, opId, payment, i.operator, now, 'refund');
      this.log('guest.payout', { operator: i.operator, data: { guest: guest.name, amount: i.amount, burned } });
    });
    return this.guests.get(guestId);
  }

  /**
   * Гость пополнил баланс сам, онлайн: деньги пришли на счёт клуба у провайдера (Click, Payme), сайт сообщил
   * об оплате. Касса зачисляет сумму на баланс — с бонусом по правилам клуба, как при пополнении на кассе.
   * Смена не нужна: через кассу эти деньги не идут; если она открыта, пополнение видно в ней как «прочее».
   * siteId — номер заявки на сайте: второй раз та же оплата не зачислится. Возвращает false, если уже зачислена.
   */
  applyOnlineTopup(i: { siteId: number; guestId: number; amount: number }): boolean {
    const extId = `online-${i.siteId}`;
    if (this.guests.hasOp(extId)) return false;
    const guest = this.guests.get(i.guestId);
    if (!Number.isInteger(i.amount) || i.amount <= 0) throw new HallError('VALIDATION', 'Сумма онлайн-пополнения — целое число сумов');
    const shift = this.openShiftRow();
    const now = this.now();
    const bonus = this.bonusFor(Math.max(0, i.amount - guest.debt));
    this.db.tx(() => {
      const { opId } = this.guests.move(i.guestId, 'topup', i.amount + bonus, { extId, bonus, other: i.amount, shiftId: shift?.id, operator: 'онлайн', note: 'Онлайн-оплата', at: now });
      if (shift) this.guestMoney(shift.id, opId, { other: i.amount }, 'онлайн', now, 'sale');
      this.log('guest.online', { data: { guest: guest.name, amount: i.amount, bonus } });
      this.payReferral(i.guestId, i.amount, now);
      this.settleGuestDebt(i.guestId, 'онлайн');
    });
    return true;
  }

  /* ---------- Онлайн-пополнение: заявки на оплату, выданные сайтом ---------- */

  /** Запомнить заявку на оплату: по ней касса потом зачислит деньги, когда сайт скажет, что оплачено */
  saveOnlineTopup(t: { id: number; guestId: number; amount: number; payUrl: string; status: string; test: boolean; expiresAt: number | null; createdBy: string }): void {
    this.db.run(
      `INSERT INTO online_topups (id, guest_id, amount, pay_url, status, test, expires_at, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET status = excluded.status`,
      t.id, t.guestId, t.amount, t.payUrl.slice(0, 1000), t.status, t.test ? 1 : 0, t.expiresAt, this.now(), t.createdBy,
    );
  }

  onlineTopup(id: number): OnlineTopupView {
    const r = this.db.get<{ id: number; guest_id: number; amount: number; pay_url: string; status: string; test: number; expires_at: number | null; created_at: number; applied_at: number | null }>(
      'SELECT * FROM online_topups WHERE id = ?', id,
    );
    if (!r) throw new HallError('NOT_FOUND', 'Онлайн-пополнение не найдено');
    const g = this.guests.get(r.guest_id);
    return { id: r.id, guestId: r.guest_id, guestName: g.name, amount: r.amount, payUrl: r.pay_url, status: r.status, test: !!r.test, expiresAt: r.expires_at, createdAt: r.created_at, applied: r.applied_at !== null, balance: g.balance };
  }

  /** Сайт сообщил новое состояние заявки; оплачено — зачисляем на баланс (один раз) */
  updateOnlineTopup(id: number, status: string): { credited: boolean } {
    const r = this.db.get<{ guest_id: number; amount: number; applied_at: number | null }>('SELECT guest_id, amount, applied_at FROM online_topups WHERE id = ?', id);
    if (!r) return { credited: false };
    this.db.run('UPDATE online_topups SET status = ? WHERE id = ?', status, id);
    if (status !== 'paid' || r.applied_at !== null) return { credited: false };
    const credited = this.applyOnlineTopup({ siteId: id, guestId: r.guest_id, amount: r.amount });
    this.db.run('UPDATE online_topups SET applied_at = ? WHERE id = ?', this.now(), id);
    return { credited };
  }

  /** Заявки, которые ещё не оплачены и не закрыты, — касса спрашивает о них сайт */
  waitingOnlineTopups(): number[] {
    return this.db.all<{ id: number }>(`SELECT id FROM online_topups WHERE applied_at IS NULL AND status = 'pending' ORDER BY id`).map((r) => r.id);
  }

  private guestMoney(shiftId: number, opId: number, p: Payment, operator: string | undefined, at: number, kind: 'sale' | 'refund'): void {
    for (const m of METHODS) {
      const v = p[m] ?? 0;
      if (v > 0) this.db.run('INSERT INTO money (at, shift_id, guest_op_id, kind, method, amount, operator) VALUES (?, ?, ?, ?, ?, ?, ?)', at, shiftId, opId, kind, m, kind === 'refund' ? -v : v, operator ?? '');
    }
  }

  /**
   * Гость сам сел за компьютер: логин и ПИН. Покупается столько минут, на сколько хватает баланса;
   * уйдёт раньше — несыгранное вернётся на баланс.
   */
  async guestLogin(pcId: number, login: string, pin: string, acceptRules = false): Promise<SessionView> {
    const pc = this.pcRow(pcId);
    const guest = this.guests.verify(login, pin);
    if (guest.expired) throw new HallError('EXPIRED', `Аккаунт не использовался больше ${this.guestRules.expireDays} дн. и закрыт — подойдите к администратору`);
    // Правила клуба: гость соглашается один раз; сменился текст — снова
    if (this.rulesHash && guest.rulesAcceptedAt === null) {
      if (!acceptRules) throw new HallError('RULES_REQUIRED', 'Нужно согласие с правилами клуба');
      this.guests.acceptRules(guest.id, this.rulesHash);
      this.log('guest.rules.accept', { pcId, data: { guest: guest.name } });
    }
    const mine = this.guestSession(guest.id);
    if (mine) {
      // Компьютер перезагрузился посреди игры — гость входит снова и продолжает
      if (mine.pc_id === pcId && mine.status !== 'starting') return this.view(mine);
      throw new HallError('GUEST_BUSY', `Вы уже играете за «${mine.pc_name}»`);
    }
    // Компьютер держит чужая бронь — гость садится за другой; своя бронь закроется при старте
    this.checkReservation(pc, { guestId: guest.id });
    const tariff = this.tariffFor(pc.zone, guest.id);
    const now = this.now();
    // Постоплата: доверенному гостю, которому не хватает денег на сессию, недостающее даётся в долг (в пределах лимита)
    const want = priceForMinutes(tariff, now, Hall.CREDIT_SESSION_MINUTES, this.tzOffsetMin);
    const lend = Math.min(Math.max(0, want - guest.balance), this.guests.availableCredit(guest.id));
    const has = guest.balance + lend;
    let minutes = minutesForAmount(tariff, now, has, this.tzOffsetMin, MAX_MINUTES);
    // Цена округляется вверх до 100 сум — на последние минуты может не хватить нескольких сумов
    while (minutes > 0 && priceForMinutes(tariff, now, minutes, this.tzOffsetMin) > has) minutes--;
    if (minutes < 1) throw new HallError('NO_BALANCE', 'На балансе не хватает и на минуту — пополните его у администратора');
    const amount = priceForMinutes(tariff, now, minutes, this.tzOffsetMin);
    const s = await this.startSession({ pcId: pc.id, guestId: guest.id, purchase: { mode: 'time', minutes }, payment: { balance: amount }, operator: 'гость', lend });
    this.log('guest.login', { pcId: pc.id, sessionId: s.id, data: { guest: guest.name } });
    return s;
  }

  /** Гость закончил сам: несыгранное возвращается на баланс */
  async guestLogout(pcId: number): Promise<SessionView> {
    const s = this.openSession(pcId);
    if (!s || !s.guest_id || s.status === 'starting') throw new HallError('NOT_ACTIVE', 'Завершить сессию может администратор');
    let payment: Payment | undefined;
    if (s.ends_at === null) {
      // Сессия без лимита оплачивается в конце: с баланса, если хватает, иначе — у администратора
      const { charge } = this.settle(s, this.now());
      if (charge > this.guests.get(s.guest_id).balance) throw new HallError('NO_BALANCE', 'На балансе не хватает — оплатите у администратора');
      payment = { balance: charge };
    }
    const done = await this.stopSession(s.id, { refundTo: 'balance', payment, operator: 'гость' });
    this.log('guest.logout', { pcId, sessionId: s.id, data: { guest: s.guest_name } });
    return done;
  }

  /* ============================== Смена ============================== */

  private openShiftRow(): { id: number } | null {
    return this.db.get<{ id: number }>(`SELECT id FROM shifts WHERE status = 'open'`) ?? null;
  }

  private requireShift(): { id: number } {
    const s = this.db.get<{ id: number }>(`SELECT id FROM shifts WHERE status = 'open'`);
    if (!s) throw new HallError('NO_SHIFT', 'Сначала откройте смену');
    return s;
  }

  private shiftView(id: number): ShiftView {
    const r = this.db.get<{ id: number; status: 'open' | 'closed'; opened_at: number; opened_by: string; cash_start: number; closed_at: number | null; closed_by: string | null; cash_counted: number | null; note: string }>(
      'SELECT * FROM shifts WHERE id = ?', id,
    );
    if (!r) throw new HallError('NOT_FOUND', 'Смена не найдена');
    const sums = this.db.all<{ method: Method; kind: 'sale' | 'refund'; total: number }>('SELECT method, kind, COALESCE(SUM(amount), 0) AS total FROM money WHERE shift_id = ? GROUP BY method, kind', id);
    const of = (m: Method) => {
      const sales = sums.find((x) => x.method === m && x.kind === 'sale')?.total ?? 0;
      // «0 − …», а не «−(…)»: иначе при нуле получается минус ноль
      const refunds = 0 - (sums.find((x) => x.method === m && x.kind === 'refund')?.total ?? 0);
      return { sales, refunds, net: sales - refunds };
    };
    const cash = of('cash');
    const collections = this.db.all<CashOut>('SELECT at, amount, note, operator FROM cash_out WHERE shift_id = ? ORDER BY id', id);
    const collected = collections.reduce((n, c) => n + c.amount, 0);
    const cashExpected = r.cash_start + cash.net - collected;
    const opSums = this.db.all<{ kind: string; total: number; bonus: number }>('SELECT kind, COALESCE(SUM(amount), 0) AS total, COALESCE(SUM(bonus), 0) AS bonus FROM guest_ops WHERE shift_id = ? GROUP BY kind', id);
    const ops = (kind: string) => opSums.find((x) => x.kind === kind)?.total ?? 0;
    const bonuses = opSums.find((x) => x.kind === 'topup')?.bonus ?? 0;
    return {
      id: r.id,
      status: r.status,
      openedAt: r.opened_at,
      openedBy: r.opened_by,
      cashStart: r.cash_start,
      closedAt: r.closed_at,
      closedBy: r.closed_by,
      cashCounted: r.cash_counted,
      note: r.note,
      cash,
      card: of('card'),
      other: of('other'),
      collected,
      collections,
      cashExpected,
      discrepancy: r.cash_counted === null ? null : r.cash_counted - cashExpected,
      sessionsStarted: this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM sessions WHERE shift_id = ? AND status <> 'cancelled'`, id)?.n ?? 0,
      // Принято и выдано — только деньги: бонус сверху считается отдельно, сгоревший при выдаче не считается
      topups: ops('topup') - bonuses,
      payouts: 0 - ops('payout') + (opSums.find((x) => x.kind === 'payout')?.bonus ?? 0),
      fromBalance: 0 - (ops('spend') + ops('return')),
      bonuses,
      bar: this.bar.shiftTotal(r.id),
    };
  }

  currentShift(): ShiftView | null {
    const s = this.db.get<{ id: number }>(`SELECT id FROM shifts WHERE status = 'open'`);
    return s ? this.shiftView(s.id) : null;
  }

  /** Отчёт смены для печати: открытая — X, сданная — Z */
  shiftReport(id: number, by: string): ShiftReport {
    return shiftReport(this.db, this.shiftView(id), { club: this.clubName, now: this.now(), by });
  }

  lastShifts(limit = 10): ShiftView[] {
    return this.db.all<{ id: number }>('SELECT id FROM shifts ORDER BY id DESC LIMIT ?', limit).map((r) => this.shiftView(r.id));
  }

  openShift(i: { cashStart: number; operator: string }): ShiftView {
    if (!Number.isInteger(i.cashStart) || i.cashStart < 0) throw new HallError('VALIDATION', 'Наличные на начало смены — целое неотрицательное число');
    if (this.currentShift()) throw new HallError('SHIFT_OPEN', 'Смена уже открыта');
    const { id } = this.db.run(`INSERT INTO shifts (ext_id, status, opened_at, opened_by, cash_start) VALUES (?, 'open', ?, ?, ?)`, randomUUID(), this.now(), i.operator, i.cashStart);
    this.log('shift.open', { operator: i.operator, data: { cashStart: i.cashStart } });
    return this.shiftView(id);
  }

  /**
   * Инкассация: забрать наличные из кассы посреди смены. Больше, чем должно лежать в кассе, забрать нельзя.
   * hideMoney — сотруднику выручка не показывается: отказ не называет, сколько денег в кассе.
   */
  collectCash(i: { amount: number; note?: string; operator: string; hideMoney?: boolean }): ShiftView {
    if (!Number.isInteger(i.amount) || i.amount < 1) throw new HallError('VALIDATION', 'Сумма — целое число больше нуля');
    const shift = this.requireShift();
    const { cashExpected } = this.shiftView(shift.id);
    if (i.amount > cashExpected) throw new HallError('NOT_ENOUGH_CASH', i.hideMoney ? 'Столько наличных в кассе быть не должно — проверьте сумму' : `В кассе должно быть ${Math.max(0, cashExpected).toLocaleString('ru-RU')} сум — забрать больше нельзя`);
    const note = (i.note ?? '').trim().slice(0, 200);
    this.db.run('INSERT INTO cash_out (at, shift_id, amount, note, operator) VALUES (?, ?, ?, ?, ?)', this.now(), shift.id, i.amount, note, i.operator);
    this.log('shift.collect', { operator: i.operator, data: { amount: i.amount, note } });
    return this.shiftView(shift.id);
  }

  /**
   * Сдать смену. Идущие сессии не мешают: время куплено заранее и деньги за него уже в этой смене;
   * если гость уйдёт раньше, возврат пройдёт по кассе следующей смены.
   */
  closeShift(i: { cashCounted: number; note?: string; operator: string }): ShiftView {
    if (!Number.isInteger(i.cashCounted) || i.cashCounted < 0) throw new HallError('VALIDATION', 'Пересчитанные наличные — целое неотрицательное число');
    const shift = this.requireShift();
    this.db.run(`UPDATE shifts SET status = 'closed', closed_at = ?, closed_by = ?, cash_counted = ?, note = ? WHERE id = ?`, this.now(), i.operator, i.cashCounted, (i.note ?? '').slice(0, 300), shift.id);
    const view = this.shiftView(shift.id);
    this.log('shift.close', { operator: i.operator, data: { cashCounted: i.cashCounted, cashExpected: view.cashExpected, discrepancy: view.discrepancy } });
    return view;
  }

  /** Сданные смены, которые ещё не ушли на сайт: справка для владельца (деньги уже ушли сессиями и пополнениями) */
  /** Сданные смены, которые сайт не принял */
  rejectedShifts(limit = 50): Array<{ id: number; closedBy: string; closedAt: number | null; cash: number; error: string }> {
    return this.db
      .all<{ id: number; closed_by: string | null; closed_at: number | null; cash_counted: number | null; sync_error: string }>(
        `SELECT id, closed_by, closed_at, cash_counted, sync_error FROM shifts WHERE status = 'closed' AND synced_at IS NULL AND sync_error IS NOT NULL ORDER BY id DESC LIMIT ?`,
        limit,
      )
      .map((r) => ({ id: r.id, closedBy: r.closed_by ?? '', closedAt: r.closed_at, cash: r.cash_counted ?? 0, error: r.sync_error }));
  }

  shiftUploadQueue(limit: number): ShiftUpload[] {
    const rows = this.db.all<{ id: number; ext_id: string }>(
      `SELECT id, ext_id FROM shifts WHERE status = 'closed' AND synced_at IS NULL AND sync_error IS NULL ORDER BY id LIMIT ?`, limit,
    );
    return rows.map((r) => {
      const v = this.shiftView(r.id);
      return {
        extId: r.ext_id,
        openedAt: new Date(v.openedAt).toISOString(),
        closedAt: new Date(v.closedAt ?? v.openedAt).toISOString(),
        openedBy: v.openedBy.slice(0, 60),
        closedBy: (v.closedBy ?? '').slice(0, 60),
        cashStart: v.cashStart,
        collected: v.collected,
        cashExpected: v.cashExpected,
        cashCounted: v.cashCounted ?? 0,
        discrepancy: v.discrepancy ?? 0,
        cashNet: v.cash.net,
        cardNet: v.card.net,
        otherNet: v.other.net,
        refunds: v.cash.refunds + v.card.refunds + v.other.refunds,
        sessions: v.sessionsStarted,
        topups: v.topups,
        payouts: v.payouts,
        fromBalance: v.fromBalance,
        bonuses: v.bonuses,
        note: v.note,
      };
    });
  }

  markShiftsUploaded(extIds: string[]): void {
    for (const e of extIds) this.db.run('UPDATE shifts SET synced_at = ?, sync_error = NULL WHERE ext_id = ?', this.now(), e);
  }

  markShiftRejected(extId: string, error: string): void {
    this.db.run('UPDATE shifts SET sync_error = ? WHERE ext_id = ?', error.slice(0, 300), extId);
  }

  /* ============================== Карта зала ============================== */

  /** Компьютер пропал со связи: в истории останется, играл ли за ним гость */
  linkLost(pcId: number, at: number, power: boolean): void {
    const s = this.openSession(pcId);
    this.links.lost(pcId, at, power, s && s.status !== 'starting' ? s.guest_name : undefined);
  }

  snapshot(): PcView[] {
    const drops = this.links.dropsToday();
    const pcs = this.db.all<PcRow & { hw: number }>('SELECT id, ext_id, name, zone, key_hash, service, mac, call_at, call_ack_at, version, hardware_was IS NOT NULL AS hw FROM pcs WHERE removed_at IS NULL ORDER BY sort, id');
    return pcs.map((pc) => {
      const s = this.openSession(pc.id);
      const session = s && s.status !== 'starting' ? this.view(s) : null;
      const online = this.link.isOnline(pc.id);
      const status: PcView['status'] = session ? (session.status === 'paused' ? 'paused' : 'busy') : pc.service ? 'service' : online ? 'free' : 'offline';
      return {
        id: pc.id,
        extId: pc.ext_id,
        name: pc.name,
        zone: pc.zone,
        mac: pc.mac,
        callAt: pc.call_at,
        reservation: this.bookings.holdFor(pc.id),
        nextBooking: this.bookings.nextFor(pc.id),
        paired: !!pc.key_hash,
        online,
        service: !!pc.service,
        status,
        session,
        net: online ? (this.link.netOf?.(pc.id) ?? null) : null,
        drops: drops.get(pc.id) ?? 0,
        wifiRefused: !online && (this.link.wifiRefused?.(pc.id) ?? false),
        muted: this.isMuted(pc.id, s && s.status !== 'starting' ? s : null),
        hardwareChanged: !!pc.hw,
      };
    });
  }

  /** Последние записи журнала — новые сверху */
  events(limit = 100): Array<{ at: number; kind: string; pcId: number | null; sessionId: number | null; operator: string; data: unknown }> {
    return this.db
      .all<{ at: number; kind: string; pc_id: number | null; session_id: number | null; operator: string; data: string }>('SELECT at, kind, pc_id, session_id, operator, data FROM events ORDER BY id DESC LIMIT ?', limit)
      .map((r) => ({ at: r.at, kind: r.kind, pcId: r.pc_id, sessionId: r.session_id, operator: r.operator, data: JSON.parse(r.data) as unknown }));
  }

  /** Журнал для сотрудника: без права видеть выручку — без того, сколько должно было лежать в кассе и сошлась ли она */
  journalFor(role: 'admin' | 'operator', limit: number): ReturnType<Hall['events']> {
    const all = this.events(limit);
    if (this.can(role, 'revenue')) return all;
    return all.map((e) => (e.kind === 'shift.close' ? { ...e, data: { cashCounted: (e.data as { cashCounted: number }).cashCounted, moneyHidden: true } } : e));
  }

  /** Запись в журнал действий снаружи — для того, что делается мимо сессий и денег (завели гостя, сменили ПИН) */
  note(kind: string, operator: string, data: Record<string, unknown> = {}): void {
    this.log(kind, { operator, data });
  }

  /** Событие безопасности в журнал кассы (перебор кода подключения и т. п.) */
  logSecurity(kind: string, data?: unknown): void {
    this.log(kind, { data });
  }

  private log(kind: string, e: { pcId?: number; sessionId?: number; operator?: string; data?: unknown }): void {
    this.db.run('INSERT INTO events (at, kind, pc_id, session_id, operator, data) VALUES (?, ?, ?, ?, ?, ?)', this.now(), kind, e.pcId ?? null, e.sessionId ?? null, e.operator ?? '', JSON.stringify(e.data ?? {}));
  }
}
