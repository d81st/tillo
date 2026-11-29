import type { MethodLabel, SessionMode, StationIcon } from '../../../shared/types';

export interface ActiveSession {
  id: number;
  stationId: number;
  stationName?: string;
  stationZone?: string;
  startedAt: string;
  hourlyRate: number;
  playersCount: number | null;
  rateKind: 'standard' | 'group';
  openedBy: string | null;
  mode: SessionMode;
  plannedMinutes: number | null;
  fixedAmount: number | null;
  packageName: string | null;
  pausedAt: string | null;
  pausedSeconds: number;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  customerDiscountPct: number;
  note: string;
  /** Старт с опозданием: на сколько минут раньше нажатия «Старт» пошло время и почему */
  lateMinutes: number;
  lateReason: string;
  /** Минуты, добавленные продлениями (их можно убрать) */
  extendedMinutes: number;
  /** Сумма за время при досрочном завершении; null — не применимо */
  earlyAmount: number | null;
  minutes: number;
  timeAmount: number;
  barAmount: number;
  totalAmount: number;
  paidAmount: number;
  debtAmount: number;
  remainingToPay: number;
  remainingSeconds: number | null;
  timeUp: boolean;
}

export interface BarSale {
  id: number;
  createdAt: string;
  total: number;
  createdBy: number;
  /** qtyUnit 1000 — товар на вес, qty в граммах */
  items: Array<{ name: string; qty: number; unitPrice?: number; amount: number; qtyUnit?: number }>;
}

export interface SessionDetail extends ActiveSession {
  barSales: BarSale[];
  serverNow: string;
}

export interface Station {
  id: number;
  name: string;
  /** Необязательная зона, которую владелец пишет сам: «VIP», «Зал 1» */
  zone: string;
  hourlyRate: number;
  groupEnabled: boolean;
  groupRate: number | null;
  isActive: boolean;
  sortOrder: number;
  icon: StationIcon;
  /** Характеристики: «RTX 4070 · i7-13700 · 240 Гц» */
  specs?: string;
  idleSince: string | null;
  activeSession: ActiveSession | null;
}

export interface SessionRow {
  id: number;
  stationId: number;
  stationName: string;
  stationZone: string;
  status: 'closed' | 'cancelled';
  startedAt: string;
  endedAt: string | null;
  hourlyRate: number;
  minutes: number | null;
  amount: number | null;
  amountFinal: number | null;
  barAmount: number;
  discountAmount: number;
  discountReason: string;
  totalDue: number | null;
  debtAmount: number;
  paymentMethod: MethodLabel | null;
  note: string;
  playersCount: number | null;
  rateKind: 'standard' | 'group';
  mode: SessionMode;
  plannedMinutes: number | null;
  pausedSeconds: number;
  lateMinutes: number;
  lateReason: string;
  customerName: string | null;
  openedBy: string | null;
  closedBy: string | null;
  shiftId: number | null;
}
