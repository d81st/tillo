import type { PayMethod } from '../account/types';

export interface RatePlan {
  id: number;
  name: string;
  zone: string | null;
  stationId: number | null;
  startsAt: string;
  endsAt: string;
  daysMask: number;
  hourlyRate: number;
  priority: number;
  isActive: boolean;
}

export interface Package {
  id: number;
  name: string;
  zone: string | null;
  kind: 'duration' | 'until';
  minutes: number | null;
  untilTime: string | null;
  price: number;
  availableFrom: string | null;
  availableTo: string | null;
  isActive: boolean;
  sortOrder: number;
  availableNow: boolean;
}

/** Часть расчёта с клиентом: оплата частями + остаток в долг */
export interface Settlement {
  payments: Array<{ method: PayMethod; amount: number }>;
  debt?: { customerId?: number; customerName?: string; phone?: string; dueDate?: string; reason?: string; overrideReason?: string };
}
