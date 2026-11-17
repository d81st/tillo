/**
 * Общие типы приложения: вход и права, оплата и расчёт с клиентом, бронь и сводка для шапки.
 * Нужны самому shared/ и нескольким разделам; типы одного раздела живут в его <раздел>.types.ts.
 */
import type { Industry, ModuleKey } from '@catalog';

/** Значок точки — выбирает владелец; категорий у точек нет */
export type StationIcon = 'station' | 'gamepad' | 'billiard' | 'vr';
export type PayMethod = 'cash' | 'card';
export type MethodLabel = 'cash' | 'card' | 'online' | 'transfer' | 'debt' | 'mixed' | 'membership';
export type Role = 'superadmin' | 'owner' | 'admin' | 'operator' | 'master' | 'waiter' | 'cook';
/** Отрасль и направления — из единого каталога backend/src/catalog/directions.ts */
export type { Industry, ModuleKey };
export type SessionMode = 'unlimited' | 'time' | 'amount' | 'package';

export type Permission =
  | 'session.start'
  | 'session.close'
  | 'session.void'
  | 'bar.sell'
  | 'bar.manage'
  | 'stations.manage'
  | 'shift.open'
  | 'shift.close'
  | 'shift.confirm'
  | 'reports.view'
  | 'expenses.manage'
  | 'debts.manage'
  | 'debts.approve'
  | 'bookings.manage'
  | 'discount.apply'
  | 'staff.manage'
  | 'settings.manage'
  | 'audit.view'
  | 'visits.manage'
  | 'visits.own'
  | 'visits.pay'
  | 'services.manage'
  | 'orders.manage'
  | 'orders.pay'
  | 'kitchen.view'
  | 'tables.manage'
  | 'sales.refund'
  | 'shop.manage'
  | 'shop.pay'
  | 'delivery.manage'
  | 'hotel.manage'
  | 'hotel.pay'
  | 'payroll.manage'
  | 'tournaments.manage'
  | 'school.manage'
  | 'school.pay'
  | 'school.own'
  | 'school.refund';

export interface User {
  id: number;
  username: string;
  fullName: string;
  role: Role;
  permissions: Permission[];
  discountLimitPct: number;
  writeoffLimit: number | null;
  /** У администратора системы клуба нет */
  businessId: number | null;
  businessName: string | null;
  /** Временный пароль: до смены приложение показывает только экран смены пароля */
  mustChangePassword: boolean;
  /** Включённые модули клуба */
  modules: ModuleKey[];
  /** Владелец уже прошёл окно первого входа */
  onboardingDone: boolean;
  /** Отрасль клуба: подписи на экране */
  industry?: Industry;
  /** Автовыход при простое, минут; 0 — выключен (владельцу всегда 0) */
  idleLogoutMin?: number;
  /** Все бизнесы этого входа (один логин — несколько бизнесов) */
  businesses?: Business[];
  /** Подписка бизнеса на Tillo: пробный период, оплата, только просмотр */
  subscription?: Subscription;
}

/**
 * Подписка бизнеса: без ограничения → оплачено → пробный период → льготные дни (срок вышел, но всё работает)
 * → только просмотр (данные видны, менять нельзя).
 */
export interface Subscription {
  state: 'free' | 'paid' | 'trial' | 'grace' | 'expired';
  /** Конец оплаченного или пробного периода */
  until: string | null;
  /** Сколько дней осталось работать */
  daysLeft: number | null;
  readOnly: boolean;
  planName: string | null;
}

/** Бизнес аккаунта: для переключателя в шапке */
export interface Business {
  businessId: number;
  name: string;
  industry: Industry;
  role: Role;
  blocked: boolean;
  canReports: boolean;
}

/** Часть расчёта с клиентом: оплата частями и, если не хватает, остаток в долг. Общая для сессий, визитов, заказов и номеров. */
export interface Settlement {
  /** online — уже оплаченная заявка по QR (onlinePaymentId) */
  payments: Array<{ method: PayMethod | 'online'; amount: number; onlinePaymentId?: number }>;
  debt?: { customerId?: number; customerName?: string; phone?: string; dueDate?: string; reason?: string; overrideReason?: string };
}

/** Статус доверия клиента: решает администратор, система подсказывает по истории */
export type TrustStatus = 'reliable' | 'normal' | 'watch' | 'stop';

export type ExpenseCategory = 'purchase' | 'salary' | 'rent' | 'utilities' | 'other' | 'prize';

export type BookingStatus = 'booked' | 'arrived' | 'cancelled' | 'no_show';

export interface Booking {
  id: number;
  stationId: number;
  stationName: string;
  stationZone: string;
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  startsAt: string;
  endsAt: string;
  minutes: number;
  /** «Без лимита» (VIP): стол до закрытия клуба, оплата по факту */
  unlimited: boolean;
  status: BookingStatus;
  /** Время наступило, клиента ждём */
  waiting: boolean;
  /** Опаздывает дольше допустимого */
  late: boolean;
  playersCount: number | null;
  note: string;
  sessionId: number | null;
  createdBy: string | null;
  createdAt: string;
  closedBy: string | null;
  closedAt: string | null;
  cancelReason: string;
}

export interface Summary {
  business: { name: string; openTime: string; closeTime: string };
  stations: { total: number; busy: number; timeUp: number; paused: number };
  timeUpSessions: Array<{ sessionId: number; stationId: number; stationName: string }>;
  shift: null | {
    id: number;
    openedAt: string;
    openedBy: string | null;
    revenue: number;
    expectedCash: number;
    cashIn: number;
    cardIn: number;
    expenses: number;
    checklist: { done: number; total: number };
  };
  today: null | { revenue: number; expenses: number; netProfit: number; sessionsCount: number };
  debts: { total: number; customers: number; dueCount: number; unapprovedCount: number; unapprovedTotal: number };
  lowStock: number;
  /** Брони ближайших часов (если модуль включён) */
  bookings: { upcoming: Booking[]; late: number } | null;
}
