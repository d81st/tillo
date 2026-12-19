/**
 * Точка и идущая на ней сессия — один тип на сервер и экран (учебник, глава 14).
 * Время — строкой ISO: экран дотикивает таймеры от него, а сервер отдаёт его так же и в сводке пульта.
 */
import type { SessionMode } from '../sessions/sessions.billing.js';

/** Значок точки — выбирает владелец; категорий у точек нет */
export type StationIcon = 'station' | 'gamepad' | 'billiard' | 'vr';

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
