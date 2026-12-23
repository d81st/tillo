import type { Sensors } from './hardware';

/** То, что отдают адреса кассы (apps/hall/src/api.ts). Меняется там — меняется здесь */

export type Role = 'admin' | 'operator';

/** Права кассира: Настройки → «Клуб» → «Права кассира»; у администратора все */
export interface Rights {
  revenue: boolean;
  payout: boolean;
  free: boolean;
  fine: boolean;
  credit: boolean;
  collect: boolean;
}

/** Режим показа (TilloKassa.exe --demo): кем войти одной кнопкой. У настоящей кассы нет */
export interface DemoInfo {
  logins: Array<{ title: string; login: string; password: string }>;
}

export interface KassaStatus {
  setup: boolean;
  club: string;
  demo?: DemoInfo;
}

export interface StaffView {
  id: number;
  login: string;
  name: string;
  role: Role;
  active: boolean;
  /** Сотрудник с сайта Tillo: входит логином сайта, правится на сайте */
  cloud?: boolean;
  /** Что ему можно (приходит из /api/me) */
  rights?: Rights;
}

export interface Payment {
  cash?: number;
  card?: number;
  other?: number;
  /** С баланса гостя с аккаунтом */
  balance?: number;
}
export type Method = 'cash' | 'card' | 'other';
/** Куда вернуть несыгранное: деньгами или гостю на баланс */
export type RefundTo = Method | 'balance';

/** Гость с балансом */
export interface GuestView {
  id: number;
  name: string;
  phone: string;
  login: string | null;
  /** ПИН задан — гость может сам сесть за компьютер */
  hasPin: boolean;
  /** Всё, что лежит на балансе, вместе с бонусом */
  balance: number;
  /** Из них бонус: тратится на время, деньгами не выдаётся */
  bonus: number;
  active: boolean;
  createdAt: number;
  /** Последняя активность гостя; аккаунт закрывается, если её не было дольше срока из правил */
  lastActiveAt: number;
  /** Срок действия аккаунта вышел: войти нельзя, пока не продлят или гость не пополнит баланс */
  expired: boolean;
  rulesAcceptedAt: number | null;
  /** Сколько клуб даёт гостю в долг (постоплата); 0 — не даёт */
  creditLimit: number;
  /** Откуда лимит: назначил администратор или уровень доверия клиента на сайте */
  creditSource: 'manual' | 'site' | null;
  creditLevel: string;
  /** Сколько гость должен клубу: гасится из денег на балансе */
  debt: number;
  /** За каким компьютером играет сейчас (в списке гостей) */
  pcName?: string | null;
}

export interface GuestOp {
  id: number;
  at: number;
  kind: 'topup' | 'payout' | 'spend' | 'return' | 'import';
  amount: number;
  /** Сколько из этого изменения — бонус (со знаком) */
  bonus: number;
  cash: number;
  card: number;
  other: number;
  balanceAfter: number;
  operator: string;
  note: string;
}

/** Скидка гостя по накопленным тратам */
export interface GuestDiscount {
  percent: number;
  /** Потрачено на время с даты правил */
  spent: number;
  next: { from: number; percent: number } | null;
}

export interface DiscountRules {
  tiers: BonusTier[];
  packages: boolean;
  since: number | null;
}

export interface GuestCard {
  guest: GuestView;
  session: SessionView | null;
  ops: GuestOp[];
  discount?: GuestDiscount;
  referral?: { referrer: { id: number; name: string } | null; paid: boolean; invited: number; paidFriends: number; earned: number };
}

export interface ReferralRules {
  inviterBonus: number;
  friendBonus: number;
  minTopup: number;
}

export type Purchase = { mode: 'time'; minutes: number } | { mode: 'amount'; amount: number } | { mode: 'package'; packageId: number };

export interface Quote {
  minutes: number;
  amount: number;
  title: string;
}

export interface SessionView {
  id: number;
  pcId: number;
  pcName: string;
  zone: string;
  guestName: string;
  /** Гость с аккаунтом; null — разовый гость */
  guestId: number | null;
  mode: 'unlimited' | 'time' | 'amount' | 'package';
  status: 'starting' | 'active' | 'paused' | 'done' | 'cancelled';
  startedAt: number;
  endsAt: number | null;
  pausedAt: number | null;
  endedAt: number | null;
  plannedMinutes: number | null;
  playedMinutes: number;
  remainingMs: number | null;
  paid: number;
  charge: number | null;
  refund: number;
  cash: number;
  card: number;
  other: number;
  /** Часть оплаты, списанная с баланса гостя */
  balance: number;
  /** Гость сел сам, своим логином */
  self?: boolean;
}

export type PcStatus = 'free' | 'busy' | 'paused' | 'service' | 'offline';

export interface PcView {
  id: number;
  name: string;
  zone: string;
  /** Сетевой адрес платы для включения по сети; пусто — не указан */
  mac: string;
  /** Гость позвал администратора, ответа ещё нет (мс, когда позвали) */
  callAt: number | null;
  /** Бронь, которая сейчас держит свободный компьютер */
  reservation: Booking | null;
  /** Ближайшая бронь компьютера */
  nextBooking: Booking | null;
  paired: boolean;
  online: boolean;
  service: boolean;
  status: PcStatus;
  session: SessionView | null;
  /** Что программа на компьютере сообщила о себе последний раз */
  reported: { locked: boolean; sessionId: string | null; at: number; sound?: { muted: boolean; volume: number } | null; sensors?: Sensors | null } | null;
  /** Через что на связи: кабель или Wi-Fi; null — не на связи или старая версия программы */
  net: 'cable' | 'wifi' | 'other' | null;
  /** Обрывов связи за сегодня */
  drops: number;
  /** Не принят: подключается по Wi-Fi, а Wi-Fi в кассе выключен (Настройки → Клуб → «Сеть зала») */
  wifiRefused: boolean;
  /** Звук выключен из кассы до конца сессии */
  muted: boolean;
  /** Железо сменилось, администратор ещё не проверил */
  hardwareChanged: boolean;
}

/** Сегодня связь обрывалась столько раз — стоит проверить кабель и сеть */
export const MANY_DROPS = 3;

export interface Band {
  from: number;
  to: number;
  hourlyRate: number;
  /** Дни недели (0 — воскресенье … 6 — суббота); нет — каждый день */
  days?: number[];
}

export interface Tariff {
  zone: string;
  hourlyRate: number;
  bands: Band[];
}

export interface Package {
  id: number;
  name: string;
  zone: string;
  minutes: number | null;
  untilMinute: number | null;
  price: number;
  saleFrom: number | null;
  saleTo: number | null;
}

interface MoneyLine {
  sales: number;
  refunds: number;
  net: number;
}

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
  cash: MoneyLine;
  card: MoneyLine;
  other: MoneyLine;
  /** Забрали из кассы за смену (инкассация) */
  collected: number;
  collections: Array<{ at: number; amount: number; note: string; operator: string }>;
  cashExpected: number;
  discrepancy: number | null;
  sessionsStarted: number;
  /** Баланс гостей за смену: принято на баланс, выдано остатков, время, оплаченное с баланса */
  topups: number;
  payouts: number;
  fromBalance: number;
  /** Начислено бонусов за пополнения */
  bonuses: number;
  /** Бар за смену: чеков и сумма (деньги уже входят в способы оплаты) */
  bar?: { count: number; total: number };
  /** Выручка скрыта от этого сотрудника: суммы — нули, наличные он пересчитывает вслепую */
  moneyHidden?: boolean;
}

type ByMethod = { cash: number; card: number; other: number };

/** Отчёт смены для печати: X — смена открыта, Z — сдана */
export interface ShiftReport {
  kind: 'X' | 'Z';
  club: string;
  at: number;
  by: string;
  shift: ShiftView;
  sales: { time: ByMethod; bar: ByMethod; balance: ByMethod };
  refunds: { time: ByMethod; bar: ByMethod; balance: ByMethod };
  refundCount: number;
  topupCount: number;
  operators: Array<{ name: string; net: number }>;
  freeMinutes: number;
  fineMinutes: number;
  /** Выручка всех смен этой кассы до этой включительно */
  grandTotal: number;
}

/** Запись истории связи; компьютеры, пропавшие одновременно, — одной записью */
export interface LinkBreak {
  kind: 'lost' | 'power' | 'update' | 'kassa';
  from: number;
  to: number | null;
  pcs: string[];
  guests: string[];
  /** Обрыв, а не выключенный компьютер */
  fault: boolean;
}

export interface LinkHistory {
  from: number;
  items: LinkBreak[];
  worst: Array<{ pc: string; drops: number; withGuest: number; downMs: number }>;
  together: number;
}

/** Коротко о связи с сайтом Tillo; null — в этой кассе она выключена */
export interface CloudBrief {
  linked: boolean;
  revoked: boolean;
  pending: number;
  rejected: number;
  lastOkAt: number | null;
  lastError: string | null;
  clockSkewMs: number | null;
  /** Онлайн-оплата клуба (Click, Payme), как её сообщил сайт; null — не подключена касса или ещё не знаем */
  online: { on: boolean; title: string; test: boolean } | null;
}

/** Заявка на онлайн-пополнение баланса: QR для гостя и её состояние */
export interface OnlineTopupView {
  id: number;
  guestId: number;
  guestName: string;
  amount: number;
  payUrl: string;
  status: string;
  test: boolean;
  expiresAt: number | null;
  createdAt: number;
  applied: boolean;
  balance: number;
}

export type CloudInfo =
  | { enabled: false }
  | (CloudBrief & {
      enabled: true;
      url: string;
      app: string;
      business: string;
      pairedAt: number | null;
      /** Постоянное подключение к сайту; нет — касса спрашивает сама */
      live: boolean;
      /** Что сайт не принял: сессии и движения по балансу гостей */
      rejectedItems: Array<{ key: string; title: string; at: number | null; amount: number; error: string }>;
    });

export interface BonusTier {
  from: number;
  percent: number;
}

export interface HallData {
  now: number;
  tzOffsetMin: number;
  club: string;
  shift: ShiftView | null;
  /** Что можно этому сотруднику */
  rights?: Rights;
  /** Лицензия кассы: состояние и что делать */
  license?: LicenseInfo;
  pcs: PcView[];
  tariffs: Tariff[];
  packages: Package[];
  /** Бонус за пополнение баланса: от суммы from — percent процентов сверху */
  bonusTiers: BonusTier[];
  /** Цены ведёт владелец на сайте Tillo — в кассе их не правят */
  pricesFromSite?: boolean;
  /** Снимки экрана компьютеров включены (Настройки → Клуб) — в панели ПК есть «Экран» */
  screenshots?: boolean;
  cloud: CloudBrief | null;
  /** Идёт показ: зал и гости придуманы */
  demo?: boolean;
}

export interface StopPreview {
  charge: number;
  refund: number;
  toPay: number;
  playedMinutes: number;
}

export interface JournalEvent {
  at: number;
  kind: string;
  pcId: number | null;
  sessionId: number | null;
  operator: string;
  data: Record<string, unknown>;
}

/* ---------- Бар: товары с сайта Tillo, продажи кассы ---------- */

export interface BarProduct {
  id: number;
  name: string;
  price: number;
  category: string;
  /** Остаток учитывается; нет — продаётся без ограничений */
  trackStock: boolean;
  stock: number;
}

export interface BarSale {
  id: number;
  at: number;
  total: number;
  cash: number;
  card: number;
  other: number;
  balance: number;
  guestName: string;
  pcName: string;
  operator: string;
  items: Array<{ productId: number; name: string; price: number; qty: number; amount: number }>;
  synced: boolean;
  syncError: string | null;
}

export interface PcImportLine {
  line: number;
  name: string;
  zone: string;
  mac: string;
  problem: string;
  action: 'add' | 'update' | 'skip';
}
export interface PcImportResult {
  lines: PcImportLine[];
  added: number;
  updated: number;
  problems: number;
}

/** Правила гостей и экрана входа (Настройки → «Клуб») */
export interface GuestRules {
  minTopup: number;
  confirmTopup: number;
  expireDays: number;
  loginIdleSec: number;
  monitorOffMin: number;
  rulesText: string;
}

export type BookingStatus = 'booked' | 'arrived' | 'cancelled' | 'noshow';

/** Бронь компьютера */
export interface Booking {
  id: number;
  pcId: number;
  pcName: string;
  zone: string;
  guestId: number | null;
  guestName: string;
  phone: string;
  from: number;
  to: number;
  status: BookingStatus;
  note: string;
  createdBy: string;
}

export interface BookingRules {
  holdBeforeMin: number;
  noShowMin: number;
}

/** Лицензия кассы (подписана сервером сайта): off — проверка не включена, none — ещё не получена, ok, warn — скоро закончится, expired — новые сессии не продаются */
export interface LicenseInfo {
  state: 'off' | 'none' | 'ok' | 'warn' | 'expired';
  pcs: number | null;
  until: number | null;
  plan: string | null;
  message: string;
  /** Почему последняя лицензия не принята */
  error?: string | null;
}

/** Выпуски программы ПК и раздача (Настройки → Клуб → «Обновление программы на ПК») */
export interface UpdatesInfo {
  enabled: boolean;
  dir: string | null;
  releases: Array<{ version: string; size: number; sha256: string; notes: string; signature: string; ok: boolean; problem: string }>;
  rollout: { version: string; auto: boolean } | null;
  pcs: Array<{ id: number; name: string; online: boolean; version: string; update: { state: 'staged' | 'failed' | 'current'; version: string; error?: string } | null }>;
}
