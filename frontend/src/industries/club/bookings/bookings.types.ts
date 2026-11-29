import type { Booking } from '../../../shared/types';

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
