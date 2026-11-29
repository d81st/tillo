import { formatTime } from '../../../../../shared/format';
import type { Booking } from '../../../../../shared/types';
import { legend } from '../../../../../core/pult';
import { cn } from '@/lib/utils';
import type { SessionRow, Station } from '../../stations.types';

/* ==================== Брони и игры за день ==================== */

/** Полосы на дорожке стола: прошедшие игры, идущая (просрочена / на паузе), брони */
const TL = {
  past: 'bg-[#2a3446] text-transparent',
  now: 'bg-[rgba(79,140,255,0.6)] text-foreground',
  over: 'bg-[rgba(255,93,93,0.65)] text-foreground',
  pause: 'bg-[rgba(162,141,255,0.55)] text-foreground',
  book: 'border border-dashed border-money-debt bg-[rgba(242,179,61,0.12)] text-money-debt',
};

export function DayTimeline({
  stations,
  sessions,
  bookings,
  window: win,
  now,
}: {
  stations: Station[];
  sessions: SessionRow[];
  bookings: Booking[];
  window: { from: number; to: number };
  now: number;
}) {
  const span = win.to - win.from;
  const pc = (t: number) => ((Math.min(Math.max(t, win.from), win.to) - win.from) / span) * 100;
  const block = (a: number, b: number, cls: string, label: string, key: string) => {
    const l = pc(a);
    const r = pc(b);
    if (r - l <= 0) return null;
    return (
      <div
        key={key}
        className={cn('absolute top-[3px] bottom-[3px] overflow-hidden rounded-[5px] px-1.5 text-[11px] leading-4 font-bold text-ellipsis whitespace-nowrap', cls)}
        style={{ left: `${l.toFixed(2)}%`, width: `${(r - l).toFixed(2)}%` }} title={label}>
        {label}
      </div>
    );
  };
  const hours: number[] = [];
  const startHour = new Date(win.from);
  startHour.setMinutes(0, 0, 0);
  for (let t = startHour.getTime() + 3600000; t < win.to; t += 2 * 3600000) hours.push(t);
  const nowPos = now >= win.from && now <= win.to ? pc(now) : null;

  return (
    <div className="overflow-x-auto overflow-y-hidden py-[3px]">
      <div className="grid min-w-[560px] grid-cols-[96px_minmax(0,1fr)] gap-y-[5px] text-[12px] lg:grid-cols-[170px_minmax(0,1fr)]">
        <div className="relative col-start-2 h-[18px] font-mono text-[11px] font-bold tracking-[-0.01em] text-faint tabular-nums">
          {hours.map((t) => (
            <span key={t} className="absolute [transform:translateX(-50%)] whitespace-nowrap" style={{ left: `${pc(t).toFixed(2)}%` }}>
              {formatTime(new Date(t))}
            </span>
          ))}
        </div>
        {stations.map((st) => {
          const a = st.activeSession;
          let curEnd = now;
          if (a?.plannedMinutes) {
            const paused = a.pausedSeconds * 1000 + (a.pausedAt ? Math.max(0, now - new Date(a.pausedAt).getTime()) : 0);
            curEnd = Math.max(now, new Date(a.startedAt).getTime() + a.plannedMinutes * 60000 + paused);
          }
          const overdue = !!a?.plannedMinutes && curEnd === now && now > new Date(a.startedAt).getTime() + a.plannedMinutes * 60000;
          return (
            <div className="contents" key={st.id}>
              <div className="self-center truncate pr-2 font-bold text-muted-foreground">{st.name}</div>
              <div className="relative h-[22px] rounded-[6px] bg-surface-2">
                {sessions
                  .filter((s) => s.stationId === st.id && s.endedAt && s.status === 'closed')
                  .map((s) => block(new Date(s.startedAt).getTime(), new Date(s.endedAt!).getTime(), TL.past, '', `s${s.id}`))}
                {a && block(new Date(a.startedAt).getTime(), curEnd, a.pausedAt ? TL.pause : overdue ? TL.over : TL.now, a.customerName || '', `a${a.id}`)}
                {bookings
                  .filter((b) => b.stationId === st.id && (b.status === 'booked' || b.status === 'no_show'))
                  .map((b) =>
                    block(new Date(b.startsAt).getTime(), new Date(b.endsAt).getTime(), b.status === 'no_show' ? `${TL.book} opacity-45 line-through` : TL.book, b.customerName, `b${b.id}`),
                  )}
                {nowPos !== null && <div className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded-[2px] bg-money-out shadow-[0_0_8px_var(--out)]" style={{ left: `${nowPos.toFixed(2)}%` }} />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const sw = 'inline-block size-3 rounded-[4px]';

export function TimelineLegend() {
  return (
    <span className={legend}>
      <span><i className={cn(sw, TL.past)} />были</span>
      <span><i className={cn(sw, TL.now)} />идёт</span>
      <span><i className={cn(sw, TL.book)} />бронь</span>
      <span><i className="inline-block h-3 w-[3px] rounded-[4px] bg-money-out" />сейчас</span>
    </span>
  );
}
