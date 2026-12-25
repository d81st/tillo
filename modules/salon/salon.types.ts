/**
 * Салон — один файл типов на сервер и экран (учебник, глава 18): услуги, мастера и график, визиты, абонементы,
 * история клиента, заработок мастеров, настройки записи через бота. Время — строкой ISO.
 */

/** Как оплачен визит: один способ, смешанно, в долг, абонементом; transfer — в старых записях */
export type SalonPayMethod = 'cash' | 'card' | 'online' | 'transfer' | 'debt' | 'mixed' | 'membership' | 'certificate';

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
  paymentMethod: SalonPayMethod | null;
  commissionAmount: number;
  cancelReason: string;
  /** Клиент записался сам через Telegram-бота */
  source: 'staff' | 'telegram';
  /** Клиент нажал «Приду» в напоминании */
  clientConfirmed: boolean;
  reminded: boolean;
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

/** День салона: записи, живая очередь, кто у мастеров и ждёт оплаты */
export interface VisitsDay {
  date: string;
  visits: Visit[];
}

/** График всех мастеров и часы салона */
export interface SalonSchedules {
  salonHours: { from: string; to: string };
  masters: MasterSchedule[];
}

/** Тариф абонемента: пакет визитов (на одну услугу или на любую) */
export interface SalonPassPlan {
  id: number;
  name: string;
  visits: number;
  price: number;
  serviceId: number | null;
  serviceName: string;
  isActive: boolean;
  /** Срок действия после продажи, дней; null — бессрочный */
  validDays: number | null;
  sortOrder: number;
}

/** Абонемент клиента: сколько визитов осталось и до какого дня */
/** Проданный абонемент или сертификат: действует, израсходован, вышел срок, отменён с возвратом */
export type PrepaidState = 'active' | 'used' | 'expired' | 'cancelled';

export interface SalonPass {
  id: number;
  customerId: number;
  customerName: string;
  name: string;
  serviceId: number | null;
  visitsTotal: number;
  visitsLeft: number;
  price: number;
  expiresAt: string | null;
  status: string;
  soldAt: string;
  state: PrepaidState;
  refundAmount: number;
}

/** Проданный сертификат в списке: код целиком не показываем — по нему платят */
export interface SalonGiftSold {
  id: number;
  codeEnd: string;
  amount: number;
  balance: number;
  buyerName: string;
  recipientName: string;
  expiresAt: string | null;
  soldAt: string;
  state: PrepaidState;
  refundAmount: number;
}

/** Формула краски клиента */
interface ColorNote {
  id: number;
  formula: string;
  visitId: number | null;
  createdAt: string;
  author: string;
}

/** Фото клиента (само изображение — отдельной функцией) */
interface ClientPhoto {
  id: number;
  visitId: number | null;
  createdAt: string;
  canHide: boolean;
}

export interface ClientHistory {
  colors: ColorNote[];
  photos: ClientPhoto[];
}
