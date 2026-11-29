import { useNavigate } from 'react-router-dom';
import { formatTime, formatUZS, plural } from '../../../shared/format';
import type { Booking, Summary } from '../../../shared/types';
import type { Station } from '../../../industries/club/stations';
import { CountUp, DashKpi, Sparkline } from './parts';
import { cn } from '@/lib/utils';

const OCC = { busy: 'bg-primary', paused: 'bg-pause', up: 'bg-money-out', soon: 'bg-money-debt', free: 'bg-[rgba(52,194,111,0.45)]' } as const;

export function PultKpis({
  showMoney, sells, delta, shift, hours, elapsedIdx, todayByHour, sm, withShifts, withStations, counts, stations, busyCount, withBookings, upcoming, bookingsToday, seeDebts,
}: {
  showMoney: boolean;
  sells: boolean;
  delta: number | null;
  shift: Summary['shift'];
  hours: number[];
  elapsedIdx: number;
  todayByHour: Array<{ hour: number; revenue: number }>;
  sm: Summary | null | undefined;
  withShifts: boolean;
  withStations: boolean;
  counts: { busy: number; up: number; paused: number; soon: number; free: number };
  stations: Station[];
  busyCount: number;
  withBookings: boolean;
  upcoming: Booking[];
  bookingsToday: Booking[];
  seeDebts: boolean;
}) {
  const navigate = useNavigate();
  let ki = 0;
  return (
    <div className="flex flex-wrap gap-3">
      {showMoney && sells ? (
        <DashKpi
          i={ki++}
          icon="chart"
          label="Выручка сегодня"
          tone="in"
          onClick={() => navigate('/reports')}
          sub={
            delta !== null ? (
              <>
                <b className={delta >= 0 ? 'text-money-in' : 'text-money-out'}>
                  {delta >= 0 ? '+' : ''}
                  {delta}%
                </b>{' '}
                к вчера на это время
              </>
            ) : shift ? (
              `смена: ${formatUZS(shift.revenue)}`
            ) : undefined
          }
          aside={<Sparkline values={hours.slice(0, elapsedIdx + 1).map((h) => todayByHour.find((x) => x.hour === h)?.revenue ?? 0)} />}
        >
          {sm?.today ? <CountUp value={sm.today.revenue} suffix="сум" /> : '—'}
        </DashKpi>
      ) : (
        withShifts && (
          <DashKpi i={ki++} icon="chart" label="Выручка смены" tone="in" onClick={() => navigate('/shift')}>
            {shift ? <CountUp value={shift.revenue} suffix="сум" /> : '—'}
          </DashKpi>
        )
      )}
      {withShifts && (
        <DashKpi i={ki++} icon="cash" label="В кассе" onClick={() => navigate('/shift')} sub={shift ? `наличные · смена с ${formatTime(shift.openedAt)}` : 'смена не открыта'}>
          {shift ? <CountUp value={shift.expectedCash} suffix="сум" /> : '—'}
        </DashKpi>
      )}
      {withStations && (
        <DashKpi
          i={ki++}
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
      )}
      {withBookings && (
        <DashKpi
          i={ki++}
          icon="calendar"
          label="Брони сегодня"
          onClick={() => navigate('/bookings')}
          sub={upcoming[0] ? `ближайшая ${formatTime(upcoming[0].startsAt)} · ${upcoming[0].stationName}` : 'больше нет'}
        >
          {bookingsToday.length}
          <small> {plural(bookingsToday.length, 'бронь', 'брони', 'броней')}</small>
        </DashKpi>
      )}
      {seeDebts && (
        <DashKpi
          i={ki++}
          icon="debt"
          label="Долги клиентов"
          tone="debt"
          onClick={() => navigate('/debtors')}
          sub={
            sm ? (
              <>
                {sm.debts.customers} {plural(sm.debts.customers, 'клиент', 'клиента', 'клиентов')}
                {sm.debts.dueCount > 0 && <b className="text-money-out"> · {sm.debts.dueCount} позвонить</b>}
              </>
            ) : undefined
          }
        >
          {sm ? <CountUp value={sm.debts.total} suffix="сум" /> : '—'}
        </DashKpi>
      )}
      {!showMoney && withShifts && (
        <DashKpi i={ki++} icon="card" label="Карта за смену" onClick={() => navigate('/shift')}>
          {shift ? <CountUp value={shift.cardIn} suffix="сум" /> : '—'}
        </DashKpi>
      )}
    </div>
  );
}
