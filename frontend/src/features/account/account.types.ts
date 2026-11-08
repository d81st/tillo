import type { Business, Industry } from '../../shared/types';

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

export interface PlatformBusiness {
  id: number;
  name: string;
  status: 'active' | 'blocked';
  createdAt: string;
  blockedAt: string | null;
  industry?: Industry;
  staffCount: number;
  owner: { id: number; username: string; fullName: string; lastSeenAt: string | null; mustChangePassword: boolean } | null;
}
