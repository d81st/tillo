import { formatTime } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui';
import type { Booking, BookingStatus } from '../../../../shared/types';
import type { BookingDay } from '../bookings.types';
import { cn } from '@/lib/utils';

export function bookingRange(b: Pick<Booking, 'startsAt' | 'endsAt' | 'unlimited'>): string {
  return b.unlimited ? `${formatTime(b.startsAt)} · без лимита` : `${formatTime(b.startsAt)}–${formatTime(b.endsAt)}`;
}

export function BookingBadge({ b }: { b: Pick<Booking, 'status' | 'waiting' | 'late'> }) {
  if (b.status === 'arrived') return <Badge tone="success" icon="check">пришёл</Badge>;
  if (b.status === 'cancelled') return <Badge>отменена</Badge>;
  if (b.status === 'no_show') return <Badge tone="danger">не пришёл</Badge>;
  if (b.late) return <Badge tone="danger" icon="clock">опаздывает</Badge>;
  if (b.waiting) return <Badge tone="warning" icon="clock">ждём</Badge>;
  return <Badge tone="info" icon="calendar">ждёт</Badge>;
}

const STATUS_CLASS: Record<BookingStatus, string> = {
  booked: 'bg-primary',
  arrived: 'bg-money-in',
  cancelled: '',
  no_show: 'border border-money-out bg-[repeating-linear-gradient(45deg,var(--out-soft),var(--out-soft)_4px,transparent_4px,transparent_8px)]',
};
/** Полоса дня точки; daybar, daybar-tick, daybar-now — метки для доски, где полоса служит шкалой */
const daybar = 'daybar relative mt-3.5 h-[30px] rounded-[8px] bg-surface-2';
const daybarTick = 'daybar-tick absolute -top-3.5 [transform:translateX(-50%)] text-[10px] text-faint tabular-nums';
const daybarNow = 'daybar-now absolute -top-[3px] -bottom-[3px] w-0.5 rounded-[2px] bg-money-out';

/** Минуты от полуночи для «ЧЧ:ММ» */
function hm(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Полоса дня точки: часы работы клуба слева направо, брони — блоками.
 * Видно свободные окна, чтобы сразу предложить клиенту время. Только для глаз — нажимают строки броней ниже.
 */
export function DayBar({ day, rows, onPick, axis = true }: { day: BookingDay; rows: Booking[]; onPick?: (b: Booking) => void; axis?: boolean }) {
  // Шкала общая для всех точек дня: по всем броням дня, а не только этой точки
  const midnight = new Date(`${day.date}T00:00:00`).getTime();
  let open = hm(day.openTime);
  let close = hm(day.closeTime);
  if (close <= open) close += 24 * 60; // через полночь
  // Брони вне часов работы тоже видны: полоса расширяется до них (по целым часам)
  for (const b of day.rows) {
    if (b.status === 'cancelled') continue;
    open = Math.min(open, Math.floor((new Date(b.startsAt).getTime() - midnight) / 3_600_000) * 60);
    close = Math.max(close, Math.ceil((new Date(b.endsAt).getTime() - midnight) / 3_600_000) * 60);
  }
  open = Math.max(0, open);
  const dayStart = midnight + open * 60_000;
  const len = (close - open) * 60_000;
  const pos = (t: number) => Math.min(100, Math.max(0, ((t - dayStart) / len) * 100));
  const ticks: number[] = [];
  for (let m = Math.ceil(open / 120) * 120; m <= close; m += 120) ticks.push(m);
  const now = Date.now();
  return (
    <div className={cn(daybar, !axis && 'm-0 h-[38px]')} aria-hidden={onPick ? undefined : true}>
      {!axis && ticks.map((m) => <span key={`l${m}`} className="absolute inset-y-0 w-px bg-border" style={{ left: `${((m - open) / (close - open)) * 100}%` }} />)}
      {axis && ticks.map((m) => (
        <span key={m} className={daybarTick} style={{ left: `${((m - open) / (close - open)) * 100}%` }}>
          {String(Math.floor(m / 60) % 24).padStart(2, '0')}
        </span>
      ))}
      {now > dayStart && now < dayStart + len && <span className={daybarNow} style={{ left: `${pos(now)}%` }} />}
      {rows
        .filter((b) => b.status !== 'cancelled')
        .map((b) => {
          const l = pos(new Date(b.startsAt).getTime());
          const r = pos(new Date(b.endsAt).getTime());
          // На доске блок — кнопка с именем клиента
          const board = onPick
            ? `flex cursor-pointer items-center overflow-hidden whitespace-nowrap px-2 text-[12px] font-bold transition-[filter,transform] duration-150 ease-[ease] hover:brightness-115 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-foreground ${b.status === 'no_show' ? 'text-money-out' : 'text-white'}`
            : '';
          const cls = cn('absolute top-1 bottom-1 min-w-1.5 rounded-[6px] p-0', STATUS_CLASS[b.status], b.status === 'booked' && b.late && 'bg-money-out', board);
          const style = { left: `${l}%`, width: `${Math.max(2, r - l)}%` };
          const title = `${formatTime(b.startsAt)}–${formatTime(b.endsAt)} ${b.customerName}`;
          return onPick ? (
            <button key={b.id} type="button" className={cls} style={style} title={title} aria-label={`Бронь: ${title}`} onClick={() => onPick(b)}>
              <span className="truncate">{b.customerName}</span>
            </button>
          ) : (
            <span key={b.id} className={cls} style={style} title={title} />
          );
        })}
    </div>
  );
}

