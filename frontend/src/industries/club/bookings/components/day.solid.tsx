/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatTime } from '../../../../shared/format';
import type { Booking, BookingStatus } from '../../../../shared/types';
import { Badge } from '../../../../solid/shared/ui';
import type { BookingDay } from '../bookings.types';

export function BookingBadge(props: { b: Pick<Booking, 'status' | 'waiting' | 'late'> }) {
  const b = () => props.b;
  return (
    <>
      {b().status === 'arrived' ? (
        <Badge tone="success" icon="check">
          пришёл
        </Badge>
      ) : b().status === 'cancelled' ? (
        <Badge>отменена</Badge>
      ) : b().status === 'no_show' ? (
        <Badge tone="danger">не пришёл</Badge>
      ) : b().late ? (
        <Badge tone="danger" icon="clock">
          опаздывает
        </Badge>
      ) : b().waiting ? (
        <Badge tone="warning" icon="clock">
          ждём
        </Badge>
      ) : (
        <Badge tone="info" icon="calendar">
          ждёт
        </Badge>
      )}
    </>
  );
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
 * Полоса дня точки (как DayBar в day.tsx): часы работы клуба слева направо, брони — блоками. Шкала общая для всех точек
 * дня. now — текущее время: отметка «сейчас» сдвигается сама.
 */
export function DayBar(props: { day: BookingDay; rows: Booking[]; now: number; onPick?: (b: Booking) => void; axis?: boolean }) {
  const axis = () => props.axis ?? true;
  const scale = () => {
    const day = props.day;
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
    const ticks: number[] = [];
    for (let m = Math.ceil(open / 120) * 120; m <= close; m += 120) ticks.push(m);
    return { open, close, dayStart: midnight + open * 60_000, len: (close - open) * 60_000, ticks };
  };
  const pos = (t: number) => {
    const s = scale();
    return Math.min(100, Math.max(0, ((t - s.dayStart) / s.len) * 100));
  };
  const at = (m: number) => `${((m - scale().open) / (scale().close - scale().open)) * 100}%`;
  return (
    <div class={cn(daybar, !axis() && 'm-0 h-[38px]')} aria-hidden={props.onPick ? undefined : 'true'}>
      <Show when={!axis()}>
        <For each={scale().ticks}>{(m) => <span class="absolute inset-y-0 w-px bg-border" style={{ left: at(m) }} />}</For>
      </Show>
      <Show when={axis()}>
        <For each={scale().ticks}>
          {(m) => (
            <span class={daybarTick} style={{ left: at(m) }}>
              {String(Math.floor(m / 60) % 24).padStart(2, '0')}
            </span>
          )}
        </For>
      </Show>
      <Show when={props.now > scale().dayStart && props.now < scale().dayStart + scale().len}>
        <span class={daybarNow} style={{ left: `${pos(props.now)}%` }} />
      </Show>
      <For each={props.rows.filter((b) => b.status !== 'cancelled')}>
        {(b) => {
          const l = () => pos(new Date(b.startsAt).getTime());
          const r = () => pos(new Date(b.endsAt).getTime());
          // На доске блок — кнопка с именем клиента
          const board = () =>
            props.onPick
              ? `flex cursor-pointer items-center overflow-hidden whitespace-nowrap px-2 text-[12px] font-bold transition-[filter,transform] duration-150 ease-[ease] hover:brightness-115 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-foreground ${b.status === 'no_show' ? 'text-money-out' : 'text-white'}`
              : '';
          const cls = () => cn('absolute top-1 bottom-1 min-w-1.5 rounded-[6px] p-0', STATUS_CLASS[b.status], b.status === 'booked' && b.late && 'bg-money-out', board());
          const style = () => ({ left: `${l()}%`, width: `${Math.max(2, r() - l())}%` });
          const title = () => `${formatTime(b.startsAt)}–${formatTime(b.endsAt)} ${b.customerName}`;
          return (
            <Show when={props.onPick} fallback={<span class={cls()} style={style()} title={title()} />}>
              <button type="button" class={cls()} style={style()} title={title()} aria-label={`Бронь: ${title()}`} onClick={() => props.onPick!(b)}>
                <span class="truncate">{b.customerName}</span>
              </button>
            </Show>
          );
        }}
      </For>
    </div>
  );
}
