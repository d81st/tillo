import type { MethodLabel } from '../../shared/types';

/* ============================== Салон ============================== */

export interface SalonService {
  id: number;
  name: string;
  category: string;
  price: number;
  durationMin: number;
  /** Свой процент мастеру за услугу; null — процент мастера */
  commissionPct: number | null;
  isActive: boolean;
  sortOrder: number;
  /** Расход материалов на одну услугу (видят те, кто настраивает услуги); null — не задан */
  materials?: { items: Array<{ ingredientId: number; name: string; qty: number; byWeight: boolean; costPrice: number; stockQty: number }>; cost: number } | null;
}

export interface SalonMaster {
  id: number;
  name: string;
  commissionPct: number;
  /** Визит, который мастер сейчас обслуживает */
  busyVisitId: number | null;
  /** Рабочие часы на дату запроса; null — выходной */
  hours?: { from: string; to: string } | null;
  /** Откуда часы: свой график, исключение на дату или часы салона */
  hoursBasis?: 'schedule' | 'day_off' | 'salon';
  hoursNote?: string;
}

/** График мастера: неделя и исключения на даты */
export interface MasterSchedule {
  id: number;
  name: string;
  /** false — работает в часы салона */
  custom: boolean;
  week: Array<{ dow: number; from: string | null; to: string | null }>;
  dayOffs: Array<{ id: number; day: string; from: string | null; to: string | null; note: string }>;
}

export interface SalonSettings {
  onlineBooking: boolean;
  remindMin: 0 | 60 | 120 | 180 | 1440;
  daysAhead: number;
  telegramModule: boolean;
  botConfigured: boolean;
  bookingLink: string | null;
}

export interface FreeSlot {
  time: string;
  startsAt: string;
  masterIds: number[];
}

export type VisitStatus = 'booked' | 'waiting' | 'in_service' | 'finished' | 'done' | 'cancelled' | 'no_show';

export interface VisitItem {
  id: number;
  serviceId: number | null;
  name: string;
  price: number;
  qty: number;
  durationMin: number;
  commissionAmount: number | null;
}

export interface Visit {
  id: number;
  status: VisitStatus;
  masterId: number | null;
  masterName: string | null;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  startsAt: string | null;
  endsAt: string | null;
  queuedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  note: string;
  items: VisitItem[];
  durationMin: number;
  servicesAmount: number;
  productsAmount: number;
  discountAmount: number;
  totalDue: number | null;
  paymentMethod: MethodLabel | null;
  commissionAmount: number;
  cancelReason: string;
  /** Клиент записался сам через Telegram-бота */
  source?: 'staff' | 'telegram';
  /** Клиент нажал «Приду» в напоминании */
  clientConfirmed?: boolean;
  reminded?: boolean;
  createdAt: string;
}

export interface MasterEarning {
  masterId: number;
  name: string;
  visits: number;
  services: number;
  products: number;
  commission: number;
}
