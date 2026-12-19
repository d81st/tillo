/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatTime } from '@/shared/format';
import type { Booking } from '@/shared/types';
import { legend } from '@modules/pult/components/parts.solid';
import type { Station } from '../../stations.types';
import type { SessionRow } from '../../../sessions/sessions.types';

/* ==================== Брони и игры за день ==================== */

/** Полосы на дорожке стола: прошедшие игры, идущая (просрочена / на паузе), брони */
const TL = {
  past: 'bg-[#2a3446] text-transparent',
  now: 'bg-[rgba(79,140,255,0.6)] text-foreground',
  over: 'bg-[rgba(255,93,93,0.65)] text-foreground',
  pause: 'bg-[rgba(162,141,255,0.55)] text-foreground',
  book: 'border border-dashed border-money-debt bg-[rgba(242,179,61,0.12)] text-money-debt',
};

/** Дорожки столов за рабочий день (как DayTimeline.tsx): дорожка стола — по месту, меняются только её полосы */
export function DayTimeline(props: { stations: Station[]; sessions: SessionRow[]; bookings: Booking[]; window: { from: number; to: number }; now: number }) {
  const span = () => props.window.to - props.window.from;
  const pc = (t: number) => ((Math.min(Math.max(t, props.window.from), props.window.to) - props.window.from) / span()) * 100;
  const Block = (p: { a: number; b: number; cls: string; label: string }) => {
    const l = () => pc(p.a);
    const r = () => pc(p.b);
    return (
      <Show when={r() - l() > 0}>
        <div
          class={cn('absolute top-[3px] bottom-[3px] overflow-hidden rounded-[5px] px-1.5 text-[11px] leading-4 font-bold text-ellipsis whitespace-nowrap', p.cls)}
          style={{ left: `${l().toFixed(2)}%`, width: `${(r() - l()).toFixed(2)}%` }}
          title={p.label}
        >
          {p.label}
        </div>
      </Show>
    );
  };
  const hours = () => {
    const out: number[] = [];
    const startHour = new Date(props.window.from);
    startHour.setMinutes(0, 0, 0);
    for (let t = startHour.getTime() + 3600000; t < props.window.to; t += 2 * 3600000) out.push(t);
    return out;
  };
  const nowPos = () => (props.now >= props.window.from && props.now <= props.window.to ? pc(props.now) : null);

  return (
    <div class="overflow-x-auto overflow-y-hidden py-[3px]">
      <div class="grid min-w-[560px] grid-cols-[96px_minmax(0,1fr)] gap-y-[5px] text-[12px] lg:grid-cols-[170px_minmax(0,1fr)]">
        <div class="relative col-start-2 h-[18px] font-mono text-[11px] font-bold tracking-[-0.01em] text-faint tabular-nums">
          <For each={hours()}>
            {(t) => (
              <span class="absolute [transform:translateX(-50%)] whitespace-nowrap" style={{ left: `${pc(t).toFixed(2)}%` }}>
                {formatTime(new Date(t))}
              </span>
            )}
          </For>
        </div>
        <For each={props.stations}>
          {(st) => {
            const a = () => st.activeSession;
            const curEnd = () => {
              const s = a();
              if (!s?.plannedMinutes) return props.now;
              const paused = s.pausedSeconds * 1000 + (s.pausedAt ? Math.max(0, props.now - new Date(s.pausedAt).getTime()) : 0);
              return Math.max(props.now, new Date(s.startedAt).getTime() + s.plannedMinutes * 60000 + paused);
            };
            const overdue = () => {
              const s = a();
              return !!s?.plannedMinutes && curEnd() === props.now && props.now > new Date(s.startedAt).getTime() + s.plannedMinutes * 60000;
            };
            return (
              <div class="contents">
                <div class="self-center truncate pr-2 font-bold text-muted-foreground">{st.name}</div>
                <div class="relative h-[22px] rounded-[6px] bg-surface-2">
                  <For each={props.sessions.filter((s) => s.stationId === st.id && s.endedAt && s.status === 'closed')}>
                    {(s) => <Block a={new Date(s.startedAt).getTime()} b={new Date(s.endedAt!).getTime()} cls={TL.past} label="" />}
                  </For>
                  <Show when={a()}>
                    {(s) => <Block a={new Date(s().startedAt).getTime()} b={curEnd()} cls={s().pausedAt ? TL.pause : overdue() ? TL.over : TL.now} label={s().customerName || ''} />}
                  </Show>
                  <For each={props.bookings.filter((b) => b.stationId === st.id && (b.status === 'booked' || b.status === 'no_show'))}>
                    {(b) => <Block a={new Date(b.startsAt).getTime()} b={new Date(b.endsAt).getTime()} cls={b.status === 'no_show' ? `${TL.book} opacity-45 line-through` : TL.book} label={b.customerName} />}
                  </For>
                  <Show when={nowPos() !== null}>
                    <div class="absolute -top-0.5 -bottom-0.5 w-0.5 rounded-[2px] bg-money-out shadow-[0_0_8px_var(--out)]" style={{ left: `${nowPos()!.toFixed(2)}%` }} />
                  </Show>
                </div>
              </div>
            );
          }}
        </For>
      </div>
    </div>
  );
}

const sw = 'inline-block size-3 rounded-[4px]';

export function TimelineLegend() {
  return (
    <span class={legend}>
      <span>
        <i class={cn(sw, TL.past)} />
        были
      </span>
      <span>
        <i class={cn(sw, TL.now)} />
        идёт
      </span>
      <span>
        <i class={cn(sw, TL.book)} />
        бронь
      </span>
      <span>
        <i class="inline-block h-3 w-[3px] rounded-[4px] bg-money-out" />
        сейчас
      </span>
    </span>
  );
}
