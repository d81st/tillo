/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { isoDate } from '../../../../../shared/format';
import type { PultCtx } from '../../../../../shared/screens';
import type { Booking } from '../../../../../shared/types';
import { Panel } from '../../../../../core/pult/components/parts.solid';
import { useAuth } from '../../../../../solid/shared/auth';
import { createLiveQuery } from '../../../../../solid/shared/hooks';
import { BOOKING_TOPICS } from '../../../bookings/bookings.time';
import * as bookingsApi from '../../../bookings/bookings.api';
import type { SessionRow } from '../../stations.types';
import * as stationsApi from '../../stations.api';
import { useLiveStations } from '../../stations.live';
import { DayTimeline, TimelineLegend } from './DayTimeline.solid';

/**
 * Пульт: дорожки столов за рабочий день (как StationsPultTimeline.tsx) — прошедшие игры, идущая и брони. Закрытая
 * сессия и новая бронь появляются на дорожке сразу (раньше — опрос раз в минуту).
 */
export default function StationsPultTimeline(props: PultCtx) {
  const { hasModule } = useAuth();
  const withBookings = () => hasModule('bookings');
  const dayISO = () => isoDate(new Date(props.window.from));
  const live = useLiveStations();
  const stations = () => (live.data() ?? []).filter((s) => s.isActive);
  const bk = createLiveQuery({
    source: () => [withBookings(), dayISO(), props.refreshKey] as const,
    fetch: ([on, d]) => (on ? bookingsApi.listBookings<{ rows: Booking[] }>(d) : Promise.resolve(null)),
    topics: BOOKING_TOPICS,
    pollMs: 60000,
  });
  const sess = createLiveQuery({
    source: () => [props.window.from, props.window.to, props.refreshKey] as const,
    fetch: ([from, to]) => stationsApi.listClosedSessions<{ rows: SessionRow[] }>(encodeURIComponent(new Date(from).toISOString()), encodeURIComponent(new Date(to).toISOString())),
    topics: ['sessions'],
    pollMs: 60000,
  });
  return (
    <Show when={stations().length > 0}>
      <Panel title={withBookings() ? 'Брони и игры за день' : 'Игры за день'} icon="calendar" class="col-span-full" i={5} actions={<TimelineLegend />}>
        <DayTimeline stations={stations()} sessions={sess.data()?.rows ?? []} bookings={bk.data()?.rows ?? []} window={props.window} now={props.now} />
      </Panel>
    </Show>
  );
}
