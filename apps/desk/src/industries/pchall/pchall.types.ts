export interface ClubApp {
  id: number;
  name: string;
  status: 'waiting' | 'active' | 'revoked';
  online: boolean;
  pairExpires: string | null;
  pairedAt: string | null;
  lastSeenAt: string | null;
  version: string;
  machine: string;
  /** Ключ приложения приходил с другого компьютера (кассу скопировали или переустановили) */
  suspectMachine: string | null;
  suspectAt: string | null;
  createdAt: string;
}

export type PcStatus = 'free' | 'busy' | 'offline' | 'service';

export interface PcHost {
  id: number;
  extId: string;
  name: string;
  zone: string;
  specs: string;
  status: PcStatus;
  statusAt: string | null;
  appName: string;
}

export interface PcHall {
  apps: ClubApp[];
  pcs: PcHost[];
  /** revenue — деньги за сегодня: сессии без части с баланса плюс пополнения (минус возвраты остатка) */
  today: { sessions: number; minutes: number; revenue: number; topups?: number };
  /** Деньги гостей на балансах: клуб их уже получил, время ещё не отыграно */
  balances?: { guests: number; total: number };
  /** Последние сданные смены кассы приложения */
  shifts?: PcShift[];
}

export interface AppCode {
  id: number;
  code: string;
  expiresAt: string;
}

/** Сданная смена кассы приложения ПК-зала */
export interface PcShift {
  id: number;
  openedAt: string;
  closedAt: string;
  openedBy: string;
  closedBy: string;
  cashStart: number;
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

/* ---------- Цены зала: задаёт владелец на сайте, касса забирает при обмене ---------- */

/** days — дни недели (0 — воскресенье … 6 — суббота); нет — каждый день */
export interface PriceBand { from: number; to: number; hourlyRate: number; days?: number[] }
/** zone '' — общий тариф: для зон без своего */
export interface PriceTariff { zone: string; hourlyRate: number; bands: PriceBand[] }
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
export interface Prices { tariffs: PriceTariff[]; packages: PricePackage[] }
export interface PricesView {
  prices: (Prices & { version: number; updatedAt: string }) | null;
  /** Цены, которые сейчас в кассе зала */
  reported: Prices | null;
  zones: string[];
}

/** Постоплата по уровням доверия: сколько в долг можно давать клиенту на каждом уровне */
export interface CreditView {
  trustOn: boolean;
  configured: boolean;
  levels: Array<{ name: string; min: number; limit: number; suggested: number }>;
}
