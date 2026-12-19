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

export interface PcHostView {
  id: number;
  extId: string;
  name: string;
  zone: string;
  specs: string;
  status: 'free' | 'busy' | 'offline' | 'service';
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

export interface PcShiftView {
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
