/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { formatTime, isoDate, plural } from '../../../../../shared/format';
import type { PultCtx } from '../../../../../shared/screens';
import type { Booking } from '../../../../../shared/types';
import { DashKpi } from '../../../../../core/pult/components/parts.solid';
import { useAuth } from '../../../../../solid/shared/auth';
import { createLiveQuery } from '../../../../../solid/shared/hooks';
import { useNavigate } from '../../../../../solid/shared/router';
import { useSummary } from '../../../../../solid/shared/summary';
import { BOOKING_TOPICS } from '../../../bookings/bookings.time';
import * as bookingsApi from '../../../bookings/bookings.api';

/**
 * Пульт: плитка «Брони сегодня» (как StationsPultKpis.tsx; занятость зала — в шапке панели «Зал»). Бронь с другого
 * устройства или из Telegram меняет число сразу (раньше — опрос раз в минуту).
 */
export default function StationsPultKpis(props: PultCtx & { i: number }) {
  const navigate = useNavigate();
  const { hasModule } = useAuth();
  const sm = useSummary();
  const withBookings = () => hasModule('bookings');
  const dayISO = () => isoDate(new Date(props.window.from));
  const bk = createLiveQuery({
    source: () => [withBookings(), dayISO(), props.refreshKey] as const,
    fetch: ([on, d]) => (on ? bookingsApi.listBookings<{ rows: Booking[] }>(d) : Promise.resolve(null)),
    topics: BOOKING_TOPICS,
    pollMs: 60000,
  });
  const upcoming = () => sm()?.bookings?.upcoming ?? [];
  const bookingsToday = () => (bk.data()?.rows ?? []).filter((b) => b.status === 'booked' || b.status === 'arrived');
  return (
    <Show when={withBookings()}>
      <DashKpi
        i={props.i}
        icon="calendar"
        label="Брони сегодня"
        onClick={() => navigate('/bookings')}
        sub={upcoming()[0] ? `ближайшая ${formatTime(upcoming()[0].startsAt)} · ${upcoming()[0].stationName}` : 'больше нет'}
      >
        {bookingsToday().length}
        <small> {plural(bookingsToday().length, 'бронь', 'брони', 'броней')}</small>
      </DashKpi>
    </Show>
  );
}
