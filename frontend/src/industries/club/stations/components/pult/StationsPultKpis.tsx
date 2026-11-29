import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../../../shared/auth';
import { usePolling } from '../../../../../shared/hooks';
import { formatTime, isoDate, plural } from '../../../../../shared/format';
import { useSummary } from '../../../../../shared/summary';
import type { Booking } from '../../../../../shared/types';
import type { PultCtx } from '../../../../../shared/screens';
import { DashKpi } from '../../../../../core/pult';
import { cn } from '@/lib/utils';
import { stationView } from '../../../plan';
import * as bookingsApi from '../../../bookings/bookings.api';
import { useLiveStations } from '../../stations.live';

const OCC = { busy: 'bg-primary', paused: 'bg-pause', up: 'bg-money-out', soon: 'bg-money-debt', free: 'bg-[rgba(52,194,111,0.45)]' } as const;

/** Пульт: плитки «Точки» (занятость по цветам) и «Брони сегодня» */
export default function StationsPultKpis({ now, window: win, i, refreshKey }: PultCtx & { i: number }) {
  const navigate = useNavigate();
  const { hasModule } = useAuth();
  const { summary: sm } = useSummary();
  const withBookings = hasModule('bookings');
  const dayISO = isoDate(new Date(win.from));
  const stations = (useLiveStations().data ?? []).filter((s) => s.isActive);
  const bk = usePolling(() => (withBookings ? bookingsApi.listBookings<{ rows: Booking[] }>(dayISO) : Promise.resolve(null)), 60000, [withBookings, dayISO, refreshKey]);
  const upcoming = sm?.bookings?.upcoming ?? [];
  const counts = { busy: 0, up: 0, paused: 0, soon: 0, free: 0 };
  for (const s of stations) {
    const v = stationView(s, now, upcoming).status;
    counts[v === 'ending' ? 'busy' : v]++;
  }
  const busyCount = counts.busy + counts.up + counts.paused;
  const bookingsToday = (bk.data?.rows ?? []).filter((b) => b.status === 'booked' || b.status === 'arrived');
  return (
    <>
      <DashKpi
        i={i}
        icon="grid"
        label="Точки"
        tone={counts.up ? 'out' : undefined}
        onClick={() => navigate('/stations')}
        aside={
          <span className="mt-1.5 flex h-2 w-full overflow-hidden rounded-[99px] bg-surface-2" aria-hidden="true">
            {(['busy', 'paused', 'up', 'soon', 'free'] as const).map((k) => (
              <i key={k} className={cn('block h-full [transition:width_0.6s]', OCC[k])} style={{ width: `${stations.length ? (counts[k] / stations.length) * 100 : 0}%` }} />
            ))}
          </span>
        }
      >
        {busyCount}
        <small> из {stations.length} заняты</small>
      </DashKpi>
      {withBookings && (
        <DashKpi
          i={i + 1}
          icon="calendar"
          label="Брони сегодня"
          onClick={() => navigate('/bookings')}
          sub={upcoming[0] ? `ближайшая ${formatTime(upcoming[0].startsAt)} · ${upcoming[0].stationName}` : 'больше нет'}
        >
          {bookingsToday.length}
          <small> {plural(bookingsToday.length, 'бронь', 'брони', 'броней')}</small>
        </DashKpi>
      )}
    </>
  );
}
