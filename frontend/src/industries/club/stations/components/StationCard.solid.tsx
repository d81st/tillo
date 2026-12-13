/** @jsxImportSource solid-js */
import { createEffect, on, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatClock, formatDuration, formatTime, formatUZS } from '../../../../shared/format';
import type { Booking } from '../../../../shared/types';
import { signalTimeUp } from '../../../../shared/timeup';
import { useAuth } from '../../../../solid/shared/auth';
import { createMediaQuery } from '../../../../solid/shared/hooks';
import { useSummary } from '../../../../solid/shared/summary';
import { Icon } from '../../../../solid/shared/icons.solid';
import { stationIcon } from '../../../../shared/station-icons';
import { Badge, Button, useToast } from '../../../../solid/shared/ui';
import { liveSession, sessionForgotten } from '../stations.billing';
import { ICON, card, head, meta, stIcon, stName, type State } from '../stations.classes';
import type { Station } from '../stations.types';

/** Ближайшая бронь точки: время, клиент; красным — если клиент уже должен быть, жёлтым — скоро */
function BookingChip(props: { b: Booking; now: number; busy: boolean }) {
  const left = () => Math.floor((new Date(props.b.startsAt).getTime() - props.now) / 60000);
  const tone = () => (props.b.waiting || (props.busy && left() <= 30) ? 'text-money-out' : left() <= 60 ? 'text-money-debt' : 'text-money-card');
  return (
    <div class={`inline-flex items-center gap-1 text-[12px] font-semibold ${tone()}`}>
      <Icon name="calendar" size={16} />
      Бронь {formatTime(props.b.startsAt)}
      {props.b.unlimited ? ' VIP' : ''} · {props.b.customerName}
      {props.b.late ? ' — опаздывает' : props.b.waiting ? ' — ждём' : props.busy && left() <= 30 ? ' — стол ещё занят' : ''}
    </div>
  );
}

/**
 * Карточка точки на рабочем экране (как StationCard.tsx): только сессия — старт, открыть, пауза, +30 мин, бар, закрыть.
 * Секунды на таймере меняют только сам текст таймера и сумму: карточка не пересоздаётся, кнопка с фокусом остаётся.
 */
export default function StationCard(props: {
  station: Station;
  now: number;
  compact?: boolean;
  onStart: (s: Station) => void;
  onOpen: (s: Station) => void;
  onClose: (s: Station) => void;
  onExtend: (s: Station) => void;
  onBar: (s: Station) => void;
  onPause: (s: Station) => void;
}) {
  const { can, user, hasModule } = useAuth();
  const toast = useToast();
  const summary = useSummary();
  const narrow = createMediaQuery('(max-width: 559px)');
  const st = () => props.station;
  const a = () => st().activeSession;
  const live = () => (a() ? liveSession(a()!, props.now) : null);
  const nextBooking = () =>
    (summary()?.bookings?.upcoming ?? [])
      .filter((b) => b.stationId === st().id)
      .sort((x, y) => x.startsAt.localeCompare(y.startsAt))[0];

  // Время вышло — звук, вибрация и уведомление один раз на сессию
  createEffect(
    on(
      () => !!live()?.timeUp,
      (up) => {
        if (up && a()) signalTimeUp(a()!.id, st().name, toast.error);
      },
    ),
  );

  return (
    <Show when={a() && live()} fallback={<FreeCard {...props} nextBooking={nextBooking()} narrow={narrow()} />}>
      {(() => {
        const l = () => live()!;
        const s = () => a()!;
        const state = (): State => (l().paused ? 'paused' : l().timeUp ? 'up' : l().warn ? 'warn' : 'busy');
        const limited = () => l().remainingSeconds !== null;
        const isOwner = () => user()?.role === 'owner';
        const canPause = () => !isOwner() && (can('session.start') || can('session.close'));
        /** Сколько клиент ещё должен доплатить: итог минус предоплата и долг */
        const left = () => Math.max(0, l().totalAmount - s().paidAmount - s().debtAmount);
        const pausedMin = () => (s().pausedAt ? Math.max(0, Math.floor((props.now - new Date(s().pausedAt!).getTime()) / 60000)) : 0);
        const timerValue = () => (limited() && !l().timeUp ? l().remainingSeconds! : limited() ? -l().remainingSeconds! : l().billableSeconds);
        const long = () => sessionForgotten(s(), props.now);
        return (
          <div class={cn(card(state()), props.compact && 'max-[559px]:col-span-2')}>
            <div class={head}>
              <div class={cn(stIcon, ICON[state()], '@max-[291px]:[grid-area:icon]')}>
                <Icon name={stationIcon(st().icon)} size={24} />
              </div>
              <div class="min-w-0 flex-1 @max-[291px]:[grid-area:main]">
                <div class={stName}>{st().name}</div>
                <div class={meta}>
                  <span class="whitespace-nowrap">{formatUZS(s().hourlyRate)}/час</span>
                  {s().playersCount ? ` · ${s().playersCount} чел` : ''}
                  {s().customerName ? ` · ${s().customerName}` : ''}
                </div>
                <Show when={nextBooking()}>{(b) => <BookingChip b={b()} now={props.now} busy />}</Show>
              </div>
              <Show
                when={l().paused}
                fallback={
                  <Show when={l().timeUp} fallback={<Badge tone="accent">Занят</Badge>}>
                    <Badge tone="danger" icon="alert">
                      Время вышло
                    </Badge>
                  </Show>
                }
              >
                <Badge tone="info" icon="pause">
                  На паузе
                </Badge>
              </Show>
            </div>

            <Show when={l().paused}>
              <div
                class="flex items-center gap-2 rounded-md bg-[rgba(162,141,255,0.14)] px-2.5 py-1.5 text-[13px] font-semibold text-pause [&_.icon]:animate-blink motion-reduce:[&_.icon]:animate-none"
                role="status"
              >
                <Icon name="pause" size={16} />
                <span>
                  Пауза с {formatTime(s().pausedAt!)} · {pausedMin() < 1 ? 'только что' : formatDuration(pausedMin())} — время не идёт
                </span>
              </div>
            </Show>

            <div
              class="flex cursor-pointer flex-wrap items-end justify-between gap-2.5"
              onClick={() => props.onOpen(st())}
              role="button"
              tabIndex={0}
              aria-label={`Открыть сессию ${st().name}`}
            >
              <div>
                <div
                  class={cn(
                    'font-mono font-bold tracking-[-0.02em] tabular-nums',
                    props.compact ? 'text-[24px]' : 'text-[30px] @max-[291px]:text-[23px]',
                    // после размера: tailwind-merge иначе выкинет leading как перебитый text-*
                    'leading-none',
                    l().paused ? 'text-muted-foreground' : l().timeUp ? 'text-money-out' : l().warn && 'text-money-debt',
                  )}
                >
                  {l().timeUp ? '+' : ''}
                  {formatClock(timerValue())}
                </div>
                <div class="mt-1 text-[12px] text-muted-foreground">
                  {l().paused ? 'остановлено · ' : ''}
                  {s().lateMinutes > 0 ? `с опозданием ${s().lateMinutes} мин · ` : ''}
                  {limited() ? (l().timeUp ? 'сверх лимита' : `осталось из ${formatDuration(s().plannedMinutes ?? 0)}`) : 'без лимита'}
                  {s().packageName ? ` · ${s().packageName}` : ''}
                </div>
              </div>
              <div class="ml-auto text-right">
                <div class="font-mono text-[20px] font-bold tracking-[-0.01em] whitespace-nowrap text-money-debt tabular-nums max-[601px]:text-[18px] @max-[291px]:text-[17px]">{formatUZS(l().totalAmount)}</div>
                <div class="text-[12px] whitespace-nowrap text-muted-foreground @max-[291px]:whitespace-normal">
                  время {formatUZS(l().timeAmount)}
                  {s().barAmount > 0 ? ` + бар ${formatUZS(s().barAmount)}` : ''}
                </div>
                <Show when={s().paidAmount > 0}>
                  <div class="mt-0.5 text-[12px] whitespace-nowrap text-money-in @max-[291px]:whitespace-normal [&_b]:text-money-debt">
                    внесено {formatUZS(s().paidAmount)}
                    <Show when={left() > 0} fallback={' · оплачено'}>
                      {' · '}
                      <b>осталось {formatUZS(left())}</b>
                    </Show>
                  </div>
                </Show>
              </div>
            </div>

            <Show when={long().forgotten && !l().timeUp}>
              <div class="flex items-center gap-1.5 text-[13px] font-semibold text-money-debt">
                <Icon name="alert" size={16} /> {long().overDay ? 'Занята больше суток' : 'Открыта дольше 6 часов'} — проверьте, не забыли ли закрыть
              </div>
            </Show>

            <div class="flex flex-wrap gap-2 [&_[data-slot=button]]:min-w-max [&_[data-slot=button]]:flex-auto">
              <Show when={canPause()}>
                <Button
                  tone={l().paused ? 'primary' : 'secondary'}
                  size="sm"
                  icon={l().paused ? 'play' : 'pause'}
                  onClick={() => props.onPause(st())}
                  title={l().paused ? 'Продолжить отсчёт времени' : 'Остановить отсчёт времени'}
                >
                  {l().paused ? 'Продолжить' : 'Пауза'}
                </Button>
              </Show>
              <Show when={limited() && can('session.start')}>
                <Button tone="secondary" size="sm" onClick={() => props.onExtend(st())}>
                  +30 мин
                </Button>
              </Show>
              <Show when={hasModule('bar') && can('bar.sell')}>
                <Button tone="secondary" size="sm" icon="cup" onClick={() => props.onBar(st())}>
                  Бар
                </Button>
              </Show>
              <Show when={can('session.close')}>
                <Button tone="danger" size="sm" icon="stop" onClick={() => props.onClose(st())}>
                  Закрыть
                </Button>
              </Show>
            </div>
          </div>
        );
      })()}
    </Show>
  );
}

/** Свободная точка: цена, бронь, сколько свободна, «Старт»; на пульте телефона — маленькая плитка */
function FreeCard(props: { station: Station; now: number; compact?: boolean; onStart: (s: Station) => void; nextBooking: Booking | undefined; narrow: boolean }) {
  const { can } = useAuth();
  const st = () => props.station;
  const idleMin = () => (st().idleSince ? Math.floor((props.now - new Date(st().idleSince!).getTime()) / 60000) : null);
  const idleText = (cap: boolean) => (idleMin() !== null && idleMin()! >= 1 ? `${cap ? 'Свободен' : 'свободен'} ${formatDuration(idleMin()!)}` : cap ? 'Свободен' : 'свободен');
  return (
    <Show
      when={!(props.compact && props.narrow)}
      fallback={
        <button
          type="button"
          class={cn(card('free'), 'gap-1 p-2.5 text-left')}
          onClick={() => can('session.start') && props.onStart(st())}
          disabled={!can('session.start')}
          aria-label={can('session.start') ? `Старт: ${st().name}` : st().name}
        >
          <div class="truncate text-[15px] leading-[1.25] font-bold">{st().name}</div>
          <div class={cn(meta, 'whitespace-nowrap')}>{formatUZS(st().hourlyRate)}/час</div>
          <Show when={props.nextBooking} fallback={<div class="truncate text-[12px] text-money-in">{idleText(false)}</div>}>
            <div class="truncate text-[12px] font-semibold text-money-card">Бронь {formatTime(props.nextBooking!.startsAt)}</div>
          </Show>
        </button>
      }
    >
      <div class={card('free')}>
        <div class={head}>
          <div class={cn(stIcon, ICON.free, '@max-[291px]:[grid-area:icon]')}>
            <Icon name={stationIcon(st().icon)} size={24} />
          </div>
          <div class="min-w-0 flex-1 @max-[291px]:[grid-area:main]">
            <div class={stName}>{st().name}</div>
            <div class={meta}>
              <Show when={st().zone}>
                <span class="@max-[291px]:hidden">{st().zone} · </span>
              </Show>
              <span class="whitespace-nowrap">{formatUZS(st().hourlyRate)}/час</span>
              <Show when={st().groupEnabled && st().groupRate}>
                <span class="whitespace-nowrap"> · 3+ чел: {formatUZS(st().groupRate)}</span>
              </Show>
            </div>
            <Show when={st().specs}>
              <div class={cn(meta, 'truncate')} title={st().specs ?? undefined}>
                {st().specs}
              </div>
            </Show>
          </div>
          <Badge tone="success">Свободен</Badge>
        </div>
        <Show when={props.nextBooking}>{(b) => <BookingChip b={b()} now={props.now} busy={false} />}</Show>
        <div class="text-[13px] text-muted-foreground">{idleText(true)}</div>
        <Show when={can('session.start')}>
          <Button tone="success" icon="play" block onClick={() => props.onStart(st())}>
            Старт
          </Button>
        </Show>
      </div>
    </Show>
  );
}
