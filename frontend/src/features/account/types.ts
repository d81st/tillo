/** Значок точки — выбирает владелец; категорий у точек нет */
export type StationIcon = 'station' | 'gamepad' | 'billiard' | 'vr';
export type PayMethod = 'cash' | 'card';
export type MethodLabel = 'cash' | 'card' | 'transfer' | 'debt' | 'mixed';
export type Role = 'superadmin' | 'owner' | 'admin' | 'operator' | 'master' | 'waiter' | 'cook';
/** Отрасль бизнеса: подписи на экране и стартовые модули */
export type Industry = 'game_club' | 'billiard' | 'salon' | 'shop' | 'cafe' | 'hotel';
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
  | 'hotel.pay';

export interface User {
  id: number;
  username: string;
  fullName: string;
  role: Role;
  permissions: Permission[];
  discountLimitPct: number;
  writeoffLimit: number | null;
  /** У администратора системы клуба нет */
  clubId: number | null;
  clubName: string | null;
  /** Временный пароль: до смены приложение показывает только экран смены пароля */
  mustChangePassword: boolean;
  /** Включённые модули клуба */
  modules: ModuleKey[];
  /** Владелец уже прошёл окно первого входа */
  onboardingDone: boolean;
  /** Отрасль клуба: подписи на экране */
  industry?: Industry;
  /** Все бизнесы этого входа (один логин — несколько бизнесов) */
  businesses?: Business[];
}

/** Бизнес аккаунта: для переключателя в шапке */
export interface Business {
  clubId: number;
  name: string;
  industry: Industry;
  role: Role;
  blocked: boolean;
  canReports: boolean;
}

/** Цифры бизнеса за период — «Все мои бизнесы» */
export interface BusinessNumbers {
  revenue: number;
  netProfit: number;
  expenses: number;
  cashNet: number;
  cardNet: number;
  checks: number;
  avgCheck: number;
}

export interface AccountOverview {
  from: string;
  to: string;
  businesses: Array<Business & {
    current: boolean;
    numbers: BusinessNumbers | null;
    previous: BusinessNumbers | null;
    shiftOpen: boolean | null;
    debts: number | null;
  }>;
  total: { numbers: BusinessNumbers; previous: BusinessNumbers } | null;
}

/** Модули по выбору владельца; клиенты и долги, сотрудники, настройки, аудит и отчёты есть всегда */
export type ModuleKey = 'stations' | 'bar' | 'shifts' | 'expenses' | 'bookings' | 'debts' | 'telegram' | 'salon' | 'cafe' | 'shop' | 'delivery' | 'hotel';

export interface PlatformClub {
  id: number;
  name: string;
  status: 'active' | 'blocked';
  createdAt: string;
  blockedAt: string | null;
  industry?: Industry;
  staffCount: number;
  owner: { id: number; username: string; fullName: string; lastSeenAt: string | null; mustChangePassword: boolean } | null;
}
