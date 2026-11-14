import type { Business, Industry, Subscription } from '../../shared/types';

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
    groupId?: number | null;
  }>;
  /** Группы владельца: общий отчёт — итог по бизнесам группы */
  groups?: Array<{ id: number; name: string; businessIds: number[]; total: { numbers: BusinessNumbers; previous: BusinessNumbers } | null }>;
  total: { numbers: BusinessNumbers; previous: BusinessNumbers } | null;
}

export interface PlatformBusiness {
  id: number;
  name: string;
  status: 'active' | 'blocked';
  createdAt: string;
  blockedAt: string | null;
  industry?: Industry;
  staffCount: number;
  owner: { id: number; username: string; fullName: string; lastSeenAt: string | null; mustChangePassword: boolean } | null;
  /** Подписка: состояние и срок — денег и клиентов бизнеса администратор системы не видит */
  subscription: Subscription;
  trialUntil: string | null;
  paidUntil: string | null;
  planId: number | null;
  /** Кто завёл бизнес: администратор системы, сам владелец при регистрации или владелец из другого своего бизнеса */
  signupSource: 'platform' | 'self' | 'owner';
  contactPhone: string;
}
