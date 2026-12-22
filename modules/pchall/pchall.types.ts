/**
 * ПК-зал на сайте — один файл типов на сервер и экран (учебник, глава 21): подключённые кассы, компьютеры, смены, сессии,
 * пополнения и гости, прайс зала и лимиты долга. Время — строкой ISO.
 */
export interface ClubAppView {
  id: number;
  name: string;
  status: 'waiting' | 'active' | 'revoked';
  /** На связи последние 2 минуты */
  online: boolean;
  pairExpires: string | null;
  pairedAt: string | null;
  lastSeenAt: string | null;
  version: string;
  machine: string;
  suspectMachine: string | null;
  suspectAt: string | null;
  createdAt: string;
}

export type PcStatus = 'free' | 'busy' | 'offline' | 'service';

export interface PcHostView {
  id: number;
  extId: string;
  name: string;
  zone: string;
  specs: string;
  status: PcStatus;
  statusAt: string | null;
  appName: string;
}

export interface PcHallView {
  apps: ClubAppView[];
  pcs: PcHostView[];
  /** revenue — деньги за сегодня: сессии без части с баланса плюс пополнения (минус возвраты остатка) */
  today: { sessions: number; minutes: number; revenue: number; topups: number };
  /** Сколько денег гостей лежит на балансах — клуб их уже получил, время ещё не отыграно */
  balances: { guests: number; total: number };
  /** Последние сданные смены кассы приложения */
  shifts: PcShiftView[];
}

interface PcShiftView {
  id: number;
  openedAt: string;
  closedAt: string;
  openedBy: string;
  closedBy: string;
  cashStart: number;
  /** Забрали из кассы посреди смены (инкассация) */
  collected: number;
  cashExpected: number;
  cashCounted: number;
  /** Пересчитано минус должно быть: меньше нуля — недостача */
  discrepancy: number;
  cashNet: number;
  cardNet: number;
  otherNet: number;
  refunds: number;
  sessions: number;
  topups: number;
  payouts: number;
  note: string;
}

export interface PcTopupView {
  id: number;
  extId: string;
  kind: 'topup' | 'refund';
  guestName: string;
  amount: number;
  bonus: number;
  cash: number;
  card: number;
  other: number;
  operator: string;
  note: string;
  at: string;
}

export interface PcGuestView {
  id: number;
  name: string;
  phone: string;
  balance: number;
  balanceAt: string | null;
}

export interface PcSessionView {
  id: number;
  extId: string;
  pcName: string;
  customerName: string;
  startedAt: string;
  endedAt: string;
  minutes: number;
  amount: number;
  discount: number;
  cash: number;
  card: number;
  other: number;
  /** Оплачено с баланса гостя */
  balance: number;
  operator: string;
  tariff: string;
}

export interface AppRef {
  id: number;
  businessId: number;
  name: string;
  /** Касса была не на связи (дольше 2 минут) и сейчас вернулась */
  cameOnline?: boolean;
}

export interface UploadResult {
  accepted: string[];
  duplicates: string[];
  rejected: Array<{ extId: string; error: string }>;
}

/** Код подключения кассы: 6 цифр, действует ограниченное время */
export interface AppCode {
  id: number;
  code: string;
  expiresAt: string;
}

/* ---------- Цены зала: задаёт владелец на сайте, касса забирает при обмене ---------- */

/** days — дни недели (0 — воскресенье … 6 — суббота); нет — каждый день */
interface PriceBand {
  from: number;
  to: number;
  hourlyRate: number;
  days?: number[];
}
/** zone '' — общий тариф: для зон без своего */
export interface PriceTariff {
  zone: string;
  hourlyRate: number;
  bands: PriceBand[];
}
export interface PricePackage {
  key?: string;
  name: string;
  zone: string;
  minutes: number | null;
  untilMinute: number | null;
  price: number;
  saleFrom: number | null;
  saleTo: number | null;
}
export interface Prices {
  tariffs: PriceTariff[];
  packages: PricePackage[];
}
/** Прайс, который прислала касса: не проверяется схемой — экран берёт поля с запасными значениями */
export interface ReportedPrices {
  tariffs: Array<Partial<PriceTariff>>;
  packages: Array<Partial<PricePackage>>;
}
export interface PricesView {
  /** Прайс на сайте; null — ещё не задан (цены ведёт касса) */
  prices: (Prices & { version: number; updatedAt: string }) | null;
  /** Что сейчас в кассе — чтобы взять за основу (касса присылает свой прайс как есть: поля могут отсутствовать) */
  reported: ReportedPrices | null;
  /** Зоны компьютеров зала — подсказка для тарифов */
  zones: string[];
}

/** Постоплата по уровням доверия: сколько в долг можно давать клиенту на каждом уровне */
export interface CreditView {
  /** Программа баллов доверия включена — без неё лимитов по уровням нет */
  trustOn: boolean;
  /** Лимиты заданы владельцем; false — постоплата по уровням выключена */
  configured: boolean;
  levels: Array<{ name: string; min: number; limit: number; suggested: number }>;
}
