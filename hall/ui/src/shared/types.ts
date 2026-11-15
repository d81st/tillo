/** То, что отдают адреса кассы (hall/src/api.ts). Меняется там — меняется здесь */

export type Role = 'admin' | 'operator';

export interface StaffView {
  id: number;
  login: string;
  name: string;
  role: Role;
  active: boolean;
}

export interface Payment {
  cash?: number;
  card?: number;
  other?: number;
}
export type Method = 'cash' | 'card' | 'other';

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
}

export type PcStatus = 'free' | 'busy' | 'paused' | 'service' | 'offline';

export interface PcView {
  id: number;
  name: string;
  zone: string;
  paired: boolean;
  online: boolean;
  service: boolean;
  status: PcStatus;
  session: SessionView | null;
  /** Что программа на компьютере сообщила о себе последний раз */
  reported: { locked: boolean; sessionId: string | null; at: number } | null;
}

export interface Band {
  from: number;
  to: number;
  hourlyRate: number;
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
  cashExpected: number;
  discrepancy: number | null;
  sessionsStarted: number;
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
}

export type CloudInfo =
  | { enabled: false }
  | (CloudBrief & {
      enabled: true;
      url: string;
      app: string;
      business: string;
      pairedAt: number | null;
      rejectedSessions: Array<{ id: number; pcName: string; endedAt: number | null; charge: number; error: string }>;
    });

export interface HallData {
  now: number;
  tzOffsetMin: number;
  club: string;
  shift: ShiftView | null;
  pcs: PcView[];
  tariffs: Tariff[];
  packages: Package[];
  cloud: CloudBrief | null;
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
