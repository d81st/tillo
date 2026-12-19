/**
 * Брони — одно описание на сервер и экран (учебник, глава 14): без библиотек. Время брони — строка ISO: так его отдаёт
 * и сводка пульта (адрес), и функции броней — сравнивать можно как строки (сортировка по startsAt).
 */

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
  /** ISO, как startsAt */
  createdAt: string;
  closedBy: string | null;
  closedAt: string | null;
  cancelReason: string;
}


export interface BookingDay {
  date: string;
  openTime: string;
  closeTime: string;
  graceMin: number;
  noShowMin: number;
  daysAhead: number;
  stations: Array<{ id: number; name: string; zone: string; icon: string; hourlyRate: number }>;
  rows: Booking[];
}

export interface BookingStats {
  total: number;
  arrived: number;
  noShow: number;
  cancelled: number;
  booked: number;
}
