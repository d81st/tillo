/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatTime, plural } from '../../../shared/format';
import { Icon } from '../../../solid/shared/icons.solid';
import { Badge } from '../../../solid/shared/ui';
import type { SalonMaster, Visit } from '../salon.types';

const minsOf = (iso: string | null) => (iso ? new Date(iso).getTime() : 0);
const hhmm = (t: number) => new Date(t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

const stat = 'flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-surface-2 px-3 py-2 text-left hover:border-border-strong';

/**
 * Пульт салона (как SalonToday.tsx): сколько записей впереди, кто в очереди, кто у мастеров, кто ждёт оплаты;
 * мастера — свободен / с клиентом / выходной; ближайшие записи, опоздания и записи из Telegram.
 */
export default function SalonToday(props: { visits: Visit[]; masters: SalonMaster[]; now: number; onOpen: (v?: Visit) => void }) {
  const booked = () => props.visits.filter((v) => v.status === 'booked' && v.startsAt).sort((a, b) => minsOf(a.startsAt) - minsOf(b.startsAt));
  const ahead = () => booked().filter((v) => minsOf(v.startsAt) >= props.now - 15 * 60_000);
  const late = () => booked().filter((v) => minsOf(v.startsAt) < props.now);
  const queue = () => props.visits.filter((v) => v.status === 'waiting');
  const inService = () => props.visits.filter((v) => v.status === 'in_service');
  const toPay = () => props.visits.filter((v) => v.status === 'finished');
  const online = () => booked().filter((v) => v.source === 'telegram');
  const done = () => props.visits.filter((v) => v.status === 'done').length;
  const next = () => booked().slice(0, 6);

  const masterState = (m: SalonMaster): { text: string; tone: string } => {
    const t = hhmm(props.now);
    const cur = inService().find((v) => v.masterId === m.id);
    if (cur) {
      const end = cur.startedAt ? minsOf(cur.startedAt) + Math.max(15, cur.durationMin) * 60_000 : 0;
      return { text: end ? `с клиентом, до ~${hhmm(end)}` : 'с клиентом', tone: 'text-primary' };
    }
    if (!m.hours) return { text: m.hoursNote ? `выходной · ${m.hoursNote}` : 'выходной', tone: 'text-faint' };
    if (t < m.hours.from) return { text: `с ${m.hours.from}`, tone: 'text-muted-foreground' };
    if (t >= m.hours.to) return { text: 'закончил день', tone: 'text-faint' };
    const nextOwn = booked().find((v) => v.masterId === m.id && minsOf(v.startsAt) > props.now);
    return { text: nextOwn ? `свободен до ${formatTime(nextOwn.startsAt)}` : `свободен до ${m.hours.to}`, tone: 'text-money-in' };
  };

  return (
    <div class="flex flex-col gap-3">
      <div class="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2 min-[560px]:grid-cols-4">
        <button type="button" class={stat} onClick={() => props.onOpen()}>
          <span class="text-[12px] text-muted-foreground">Записей впереди</span>
          <b class="text-[20px] tabular-nums">{ahead().length}</b>
          <Show when={online().length > 0}>
            <span class="text-[12px] text-primary">из Telegram: {online().length}</span>
          </Show>
        </button>
        <button type="button" class={stat} onClick={() => props.onOpen()}>
          <span class="text-[12px] text-muted-foreground">Живая очередь</span>
          <b class={cn('text-[20px] tabular-nums', queue().length > 0 && 'text-money-debt')}>{queue().length}</b>
          <Show when={queue()[0]?.queuedAt}>
            <span class="text-[12px] text-muted-foreground">ждёт с {formatTime(queue()[0].queuedAt!)}</span>
          </Show>
        </button>
        <button type="button" class={stat} onClick={() => props.onOpen()}>
          <span class="text-[12px] text-muted-foreground">У мастеров</span>
          <b class="text-[20px] tabular-nums">{inService().length}</b>
          <span class="text-[12px] text-muted-foreground">обслужено: {done()}</span>
        </button>
        <button type="button" class={cn(stat, toPay().length > 0 && 'border-money-debt')} onClick={() => props.onOpen(toPay()[0])}>
          <span class="text-[12px] text-muted-foreground">Ждут оплаты</span>
          <b class={cn('text-[20px] tabular-nums', toPay().length > 0 && 'text-money-debt')}>{toPay().length}</b>
        </button>
      </div>

      <Show when={late().length > 0}>
        <button type="button" class="flex items-center gap-2 rounded-md border border-money-out bg-[var(--out-soft)] px-3 py-2 text-left text-[14px]" onClick={() => props.onOpen(late()[0])}>
          <Icon name="alert" size={20} class="shrink-0 text-money-out" />
          <span class="min-w-0 flex-1">
            <b>
              {late().length} {plural(late().length, 'клиент опаздывает', 'клиента опаздывают', 'клиентов опаздывают')}
            </b>
            <span class="text-muted-foreground">
              {' '}
              ·{' '}
              {late()
                .map((v) => `${formatTime(v.startsAt)} ${v.customerName ?? 'клиент'}`)
                .slice(0, 2)
                .join(', ')}
            </span>
          </span>
        </button>
      </Show>

      <Show when={props.masters.length > 0}>
        <div class="flex flex-col gap-1">
          <div class="text-[12px] font-bold tracking-[0.06em] text-muted-foreground uppercase">Мастера</div>
          <For each={props.masters}>
            {(m) => {
              const s = () => masterState(m);
              return (
                <div class="flex min-h-[36px] items-center justify-between gap-2 border-b border-border py-1 last:border-0">
                  <span class="truncate font-semibold">{m.name}</span>
                  <span class={cn('shrink-0 text-[13px]', s().tone)}>{s().text}</span>
                </div>
              );
            }}
          </For>
        </div>
      </Show>

      <div class="flex flex-col gap-1">
        <div class="text-[12px] font-bold tracking-[0.06em] text-muted-foreground uppercase">Ближайшие записи</div>
        <Show when={next().length > 0} fallback={<div class="text-[14px] text-muted-foreground">На сегодня записей больше нет.</div>}>
          <For each={next()}>
            {(v) => (
              <button type="button" class="flex min-h-[44px] items-center gap-2.5 rounded-md px-1 text-left hover:bg-surface-2" onClick={() => props.onOpen(v)}>
                <span class={cn('w-12 shrink-0 font-mono font-bold tabular-nums', minsOf(v.startsAt) < props.now && 'text-money-out')}>{formatTime(v.startsAt)}</span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-semibold">{v.customerName ?? 'Клиент'}</span>
                  <span class="block truncate text-[12.5px] text-muted-foreground">
                    {v.items.map((i) => i.name).join(', ') || 'услуги не выбраны'}
                    {v.masterName ? ` · ${v.masterName}` : ''}
                  </span>
                </span>
                <Show when={v.source === 'telegram'}>
                  <Badge tone="info" icon="send">
                    TG
                  </Badge>
                </Show>
                <Show when={v.clientConfirmed}>
                  <Badge tone="success" icon="check">
                    придёт
                  </Badge>
                </Show>
              </button>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
}
