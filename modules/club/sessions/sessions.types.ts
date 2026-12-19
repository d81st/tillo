/**
 * Сессии клуба — один тип на сервер и экран (учебник, глава 14): открытая сессия с чеками бара, счёт перед оплатой,
 * предпросчёт старта и закрытые в истории. Время — строкой ISO, как у идущей сессии на точке: экран считает от неё.
 */
import type { SessionMode } from './sessions.billing.js';
import type { ActiveSession } from '../stations/stations.types.js';

/** Как оплачена сессия: один способ, смешанно, в долг, абонементом; transfer — в старых записях */
export type SessionPayMethod = 'cash' | 'card' | 'online' | 'transfer' | 'debt' | 'mixed' | 'membership';

export interface BarSaleItem {
  name: string;
  qty: number;
  unitPrice?: number;
  amount: number;
  /** 1000 — товар на вес, qty в граммах */
  qtyUnit?: number;
}

/** Чек бара, записанный на сессию (оплатится при закрытии) */
export interface BarSale {
  id: number;
  createdAt: string;
  total: number;
  createdBy: number;
  items: BarSaleItem[];
}

export interface SessionDetail extends ActiveSession {
  barSales: BarSale[];
  serverNow: string;
}

/** Счёт перед оплатой: время, бар, внесённое и остаток — на момент serverNow */
export interface SessionPreview {
  minutes: number;
  startedAt: string;
  pausedSeconds: number;
  amount: number;
  mode: SessionMode;
  plannedMinutes: number | null;
  packageName: string | null;
  /** Сумма за время при досрочном завершении (по факту, не дороже купленного); null — не применимо */
  earlyAmount: number | null;
  hourlyRate: number;
  barAmount: number;
  barItems: BarSaleItem[];
  barSales: BarSale[];
  totalAmount: number;
  paidAmount: number;
  debtAmount: number;
  remainingToPay: number;
  customerId: number | null;
  customerName: string | null;
  customerDiscountPct: number;
  serverNow: string;
}

/** Предпросчёт при выборе лимита: «2 часа = 60 000 сум, до 13:22» / «15 000 сум = 30 минут» */
export interface SessionQuote {
  hourlyRate: number;
  rateKind: 'standard' | 'group';
  ratePlanName: string | null;
  plannedMinutes: number | null;
  fixedAmount: number | null;
  packageName: string | null;
  endsAt: string | null;
}

/** Закрытая или отменённая сессия в истории */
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
  paymentMethod: SessionPayMethod | null;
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

/** Страница истории: строки, всего по фильтрам и выручка по ним */
export interface SessionPage {
  rows: SessionRow[];
  total: number;
  sum: number;
  limit: number;
  offset: number;
}
