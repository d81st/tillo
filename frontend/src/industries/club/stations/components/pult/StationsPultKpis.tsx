import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../../../shared/auth';
import { usePolling } from '../../../../../shared/hooks';
import { formatTime, isoDate, plural } from '../../../../../shared/format';
import { useSummary } from '../../../../../shared/summary';
import type { Booking } from '../../../../../shared/types';
import type { PultCtx } from '../../../../../shared/screens';
import { DashKpi } from '../../../../../core/pult';
import * as bookingsApi from '../../../bookings/bookings.api';

/** Пульт: плитка «Брони сегодня» (занятость зала — в шапке панели «Зал», здесь не повторяем) */
export default function StationsPultKpis({ window: win, i, refreshKey }: PultCtx & { i: number }) {
  const navigate = useNavigate();
  const { hasModule } = useAuth();
  const { summary: sm } = useSummary();
  const withBookings = hasModule('bookings');
  const dayISO = isoDate(new Date(win.from));
  const bk = usePolling(() => (withBookings ? bookingsApi.listBookings<{ rows: Booking[] }>(dayISO) : Promise.resolve(null)), 60000, [withBookings, dayISO, refreshKey]);
  if (!withBookings) return null;
  const upcoming = sm?.bookings?.upcoming ?? [];
  const bookingsToday = (bk.data?.rows ?? []).filter((b) => b.status === 'booked' || b.status === 'arrived');
  return (
    <DashKpi
      i={i}
      icon="calendar"
      label="Брони сегодня"
      onClick={() => navigate('/bookings')}
      sub={upcoming[0] ? `ближайшая ${formatTime(upcoming[0].startsAt)} · ${upcoming[0].stationName}` : 'больше нет'}
    >
      {bookingsToday.length}
      <small> {plural(bookingsToday.length, 'бронь', 'брони', 'броней')}</small>
    </DashKpi>
  );
}
