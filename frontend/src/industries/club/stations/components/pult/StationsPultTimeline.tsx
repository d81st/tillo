import { useAuth } from '../../../../../shared/auth';
import { usePolling } from '../../../../../shared/hooks';
import { isoDate } from '../../../../../shared/format';
import type { Booking } from '../../../../../shared/types';
import type { PultCtx } from '../../../../../shared/screens';
import { Panel } from '../../../../../core/pult';
import * as bookingsApi from '../../../bookings/bookings.api';
import type { SessionRow } from '../../stations.types';
import * as stationsApi from '../../stations.api';
import { useLiveStations } from '../../stations.live';
import { DayTimeline, TimelineLegend } from './DayTimeline';

/** Пульт: дорожки столов за рабочий день — прошедшие игры, идущая и брони */
export default function StationsPultTimeline({ now, window: win, refreshKey }: PultCtx) {
  const { hasModule } = useAuth();
  const withBookings = hasModule('bookings');
  const dayISO = isoDate(new Date(win.from));
  const stations = (useLiveStations().data ?? []).filter((s) => s.isActive);
  const bk = usePolling(() => (withBookings ? bookingsApi.listBookings<{ rows: Booking[] }>(dayISO) : Promise.resolve(null)), 60000, [withBookings, dayISO, refreshKey]);
  const sess = usePolling(
    () => stationsApi.listClosedSessions<{ rows: SessionRow[] }>(encodeURIComponent(new Date(win.from).toISOString()), encodeURIComponent(new Date(win.to).toISOString())),
    60000,
    [win.from, refreshKey],
  );
  if (stations.length === 0) return null;
  return (
    <Panel title={withBookings ? 'Брони и игры за день' : 'Игры за день'} icon="calendar" className="col-span-full" i={5} actions={<TimelineLegend />}>
      <DayTimeline stations={stations} sessions={sess.data?.rows ?? []} bookings={bk.data?.rows ?? []} window={win} now={now} />
    </Panel>
  );
}
