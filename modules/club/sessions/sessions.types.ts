/**
 * Сессии клуба глазами экрана: открытая сессия с баром и закрытые в истории.
 * Пока сессии говорят адресами, тип описывает экран; переводом сессий на функции он станет общим с сервером.
 */
import type { MethodLabel } from '@/shared/types';
import type { SessionMode } from './sessions.billing';
import type { ActiveSession } from '../stations/stations.types';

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
