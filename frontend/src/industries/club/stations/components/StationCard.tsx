import { memo, useEffect } from 'react';
import { useAuth } from '../../../../shared/auth';
import { liveSession, sessionForgotten } from '../stations.billing';
import { formatClock, formatDuration, formatTime, formatUZS } from '../../../../shared/format';
import { Icon, stationIcon } from '../../../../shared/icons';
import { signalTimeUp, useSummary } from '../../../../shared/summary';
import { Badge, Button, useToast } from '../../../../shared/ui';
import type { Booking } from '../../../../shared/types';
import type { Station } from '../stations.types';
import { cn } from '@/lib/utils';
import { useMediaQuery } from '../../../../shared/hooks';

/** Сетка карточек точек: колонок столько, сколько влезает (с боковым меню на 1024–1279 — две) */
export const stationsGrid = 'grid grid-cols-[1fr] gap-2.5 min-[560px]:grid-cols-2 min-[900px]:grid-cols-3 lg:max-xl:grid-cols-2 min-[1500px]:grid-cols-4';
/** Пульт на телефоне: занятые точки — во всю ширину, свободные — плитками по две в ряд */
export const stationsGridCompact = 'grid grid-cols-2 gap-2.5 min-[900px]:grid-cols-3 lg:max-xl:grid-cols-2 min-[1500px]:grid-cols-4';
/** Значок точки в квадрате; цвет карточки задаёт состояние */
export const stIcon = 'grid size-10 flex-shrink-0 place-items-center rounded-[12px]';

type State = 'free' | 'busy' | 'warn' | 'up' | 'paused';

/** Цвет состояния: полоска сверху (--st-c), рамка, значок — как на карте зала. У игры и паузы рамка не меняется при наведении */
const CARD: Record<State, string> = {
  free: 'bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] [--st-c:rgba(52,194,111,0.55)] hover:border-border-strong',
  busy: 'bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] [--st-c:var(--accent)] border-[rgba(79,140,255,0.45)] hover:border-[rgba(79,140,255,0.45)]',
  warn: 'bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] [--st-c:var(--debt)] border-money-debt hover:border-border-strong',
  up: 'bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] [--st-c:var(--out)] border-money-out hover:border-border-strong',
  paused:
    'bg-[repeating-linear-gradient(135deg,rgba(162,141,255,0.07)_0_10px,transparent_10px_20px)] [--st-c:var(--pause)] border-dashed border-pause hover:border-pause',
};
const ICON: Record<State, string> = {
  free: 'bg-[var(--in-soft)] text-money-in',
  busy: 'bg-[var(--accent-soft)] text-primary',
  warn: 'bg-[var(--debt-soft)] text-money-debt',
  up: 'bg-[var(--out-soft)] text-money-out',
  paused: 'bg-[rgba(162,141,255,0.14)] text-pause',
};
const card = (state: State) =>
  cn(
    '@container relative flex min-w-0 flex-col gap-2.5 overflow-hidden rounded-lg border border-border bg-card p-3',
    '[transition:border-color_0.2s,transform_0.2s_var(--ease),box-shadow_0.2s,background-color_0.3s] motion-reduce:transition-none',
    'animate-card-in nth-2:[animation-delay:30ms] nth-3:[animation-delay:60ms] nth-4:[animation-delay:90ms] nth-[n+5]:[animation-delay:120ms] motion-reduce:animate-none',
    "before:absolute before:inset-x-0 before:top-0 before:h-[3px] before:bg-[var(--st-c)] before:[transition:background_0.4s] before:content-['']",
    CARD[state],
  );
/** Шапка: значок, название, статус; в узкой карточке статус встаёт над названием */
const head =
  "flex items-start gap-2.5 @max-[291px]:grid @max-[291px]:grid-cols-[40px_minmax(0,1fr)] @max-[291px]:items-start @max-[291px]:gap-x-2.5 @max-[291px]:gap-y-1 @max-[291px]:[grid-template-areas:'icon_badge'_'icon_main'] @max-[291px]:[&>[data-slot=badge]]:[grid-area:badge] @max-[291px]:[&>[data-slot=badge]]:justify-self-start";
const name = 'text-[16px] leading-[1.25] font-bold [overflow-wrap:break-word]';
const meta = 'text-[13px] text-muted-foreground [overflow-wrap:anywhere]';

/** Ближайшая бронь точки: время, клиент; красным — если клиент уже должен быть, жёлтым — скоро */
function BookingChip({ b, now, busy }: { b: Booking; now: number; busy: boolean }) {
  const left = Math.floor((new Date(b.startsAt).getTime() - now) / 60000);
  const tone = b.waiting || (busy && left <= 30) ? 'text-money-out' : left <= 60 ? 'text-money-debt' : 'text-money-card';
  return (
    <div className={`inline-flex items-center gap-1 text-[12px] font-semibold ${tone}`}>
      <Icon name="calendar" size={16} />
      Бронь {formatTime(b.startsAt)}{b.unlimited ? ' VIP' : ''} · {b.customerName}
      {b.late ? ' — опаздывает' : b.waiting ? ' — ждём' : busy && left <= 30 ? ' — стол ещё занят' : ''}
    </div>
  );
}

interface Props {
  station: Station;
  now: number;
  compact?: boolean;
  onStart: (s: Station) => void;
  onOpen: (s: Station) => void;
  onClose: (s: Station) => void;
  onExtend: (s: Station) => void;
  onBar: (s: Station) => void;
  /** Пауза / продолжить прямо с карточки */
  onPause: (s: Station) => void;
}

/** Карточка точки на рабочем экране: только сессия (старт / открыть / закрыть). Управление точками — в настройках. */
/** Карточка перерисовывается, только когда меняются её данные или время (memo) */
export default memo(StationCard);

function StationCard({ station, now, compact, onStart, onOpen, onClose, onExtend, onBar, onPause }: Props) {
  const { can, user, hasModule } = useAuth();
  const toast = useToast();
  const narrow = useMediaQuery('(max-width: 559px)');
  const a = station.activeSession;
  const live = a ? liveSession(a, now) : null;
  const { summary } = useSummary();
  const nextBooking = (summary?.bookings?.upcoming ?? [])
    .filter((b) => b.stationId === station.id)
    .sort((x, y) => x.startsAt.localeCompare(y.startsAt))[0];

  useEffect(() => {
    if (a && live?.timeUp) signalTimeUp(a.id, station.name, toast.error);
  }, [a, live?.timeUp, station.name, toast]);

  if (!a || !live) {
    const idleMin = station.idleSince ? Math.floor((now - new Date(station.idleSince).getTime()) / 60000) : null;
    // Пульт на телефоне: свободная точка — маленькая плитка, нажатие — старт
    if (compact && narrow) {
      const startable = can('session.start');
      return (
        <button type="button" className={cn(card('free'), 'gap-1 p-2.5 text-left')} onClick={() => startable && onStart(station)} disabled={!startable} aria-label={startable ? `Старт: ${station.name}` : station.name}>
          <div className="truncate text-[15px] leading-[1.25] font-bold">{station.name}</div>
          <div className={cn(meta, 'whitespace-nowrap')}>{formatUZS(station.hourlyRate)}/час</div>
          {nextBooking ? (
            <div className="truncate text-[12px] font-semibold text-money-card">Бронь {formatTime(nextBooking.startsAt)}</div>
          ) : (
            <div className="truncate text-[12px] text-money-in">{idleMin !== null && idleMin >= 1 ? `свободен ${formatDuration(idleMin)}` : 'свободен'}</div>
          )}
        </button>
      );
    }
    return (
      <div className={card('free')}>
        <div className={head}>
          <div className={cn(stIcon, ICON.free, '@max-[291px]:[grid-area:icon]')}>
            <Icon name={stationIcon(station.icon)} size={24} />
          </div>
          <div className="min-w-0 flex-1 @max-[291px]:[grid-area:main]">
            <div className={name}>{station.name}</div>
            <div className={meta}>
              {station.zone && <span className="@max-[291px]:hidden">{station.zone} · </span>}
              <span className="whitespace-nowrap">{formatUZS(station.hourlyRate)}/час</span>
              {station.groupEnabled && station.groupRate ? <span className="whitespace-nowrap"> · 3+ чел: {formatUZS(station.groupRate)}</span> : ''}
            </div>
            {station.specs && <div className={cn(meta, 'truncate')} title={station.specs}>{station.specs}</div>}
          </div>
          <Badge tone="success">Свободен</Badge>
        </div>
        {nextBooking && <BookingChip b={nextBooking} now={now} busy={false} />}
        <div className="text-[13px] text-muted-foreground">{idleMin !== null && idleMin >= 1 ? `Свободен ${formatDuration(idleMin)}` : 'Свободен'}</div>
        {can('session.start') && (
          <Button tone="success" icon="play" block onClick={() => onStart(station)}>
            Старт
          </Button>
        )}
      </div>
    );
  }

  const state: State = live.paused ? 'paused' : live.timeUp ? 'up' : live.warn ? 'warn' : 'busy';
  const limited = live.remainingSeconds !== null;
  const isOwner = user?.role === 'owner';
  const canPause = !isOwner && (can('session.start') || can('session.close'));
  /** Сколько клиент ещё должен доплатить: итог минус предоплата и долг */
  const left = Math.max(0, live.totalAmount - a.paidAmount - a.debtAmount);
  const pausedMin = a.pausedAt ? Math.max(0, Math.floor((now - new Date(a.pausedAt).getTime()) / 60000)) : 0;
  const timerValue = limited && !live.timeUp ? live.remainingSeconds! : limited ? -live.remainingSeconds! : live.billableSeconds;
  const long = sessionForgotten(a, now);

  return (
    <div className={cn(card(state), compact && 'max-[559px]:col-span-2')}>
      <div className={head}>
        <div className={cn(stIcon, ICON[state], '@max-[291px]:[grid-area:icon]')}>
          <Icon name={stationIcon(station.icon)} size={24} />
        </div>
        <div className="min-w-0 flex-1 @max-[291px]:[grid-area:main]">
          <div className={name}>{station.name}</div>
          <div className={meta}>
            <span className="whitespace-nowrap">{formatUZS(a.hourlyRate)}/час</span>
            {a.playersCount ? ` · ${a.playersCount} чел` : ''}
            {a.customerName ? ` · ${a.customerName}` : ''}
          </div>
          {nextBooking && <BookingChip b={nextBooking} now={now} busy />}
        </div>
        {live.paused ? (
          <Badge tone="info" icon="pause">На паузе</Badge>
        ) : live.timeUp ? (
          <Badge tone="danger" icon="alert">Время вышло</Badge>
        ) : (
          <Badge tone="accent">Занят</Badge>
        )}
      </div>

      {live.paused && (
        <div
          className="flex items-center gap-2 rounded-md bg-[rgba(162,141,255,0.14)] px-2.5 py-1.5 text-[13px] font-semibold text-pause [&_.icon]:animate-blink motion-reduce:[&_.icon]:animate-none"
          role="status"
        >
          <Icon name="pause" size={16} />
          <span>
            Пауза с {formatTime(a.pausedAt!)} · {pausedMin < 1 ? 'только что' : formatDuration(pausedMin)} — время не идёт
          </span>
        </div>
      )}

      <div className="flex cursor-pointer flex-wrap items-end justify-between gap-2.5" onClick={() => onOpen(station)} role="button" tabIndex={0} aria-label={`Открыть сессию ${station.name}`}>
        <div>
          <div
            className={cn(
              'font-mono font-bold tracking-[-0.02em] tabular-nums',
              compact ? 'text-[24px]' : 'text-[30px] @max-[291px]:text-[23px]',
              // после размера: tailwind-merge иначе выкинет leading как перебитый text-*
              'leading-none',
              live.paused ? 'text-muted-foreground' : live.timeUp ? 'text-money-out' : live.warn && 'text-money-debt',
            )}
          >
            {live.timeUp ? '+' : ''}
            {formatClock(timerValue)}
          </div>
          <div className="mt-1 text-[12px] text-muted-foreground">
            {live.paused ? 'остановлено · ' : ''}
            {a.lateMinutes > 0 ? `с опозданием ${a.lateMinutes} мин · ` : ''}
            {limited ? (live.timeUp ? 'сверх лимита' : `осталось из ${formatDuration(a.plannedMinutes ?? 0)}`) : 'без лимита'}
            {a.packageName ? ` · ${a.packageName}` : ''}
          </div>
        </div>
        <div className="ml-auto text-right">
          <div className="font-mono text-[20px] font-bold tracking-[-0.01em] whitespace-nowrap text-money-debt tabular-nums max-[601px]:text-[18px] @max-[291px]:text-[17px]">{formatUZS(live.totalAmount)}</div>
          <div className="text-[12px] whitespace-nowrap text-muted-foreground @max-[291px]:whitespace-normal">
            время {formatUZS(live.timeAmount)}
            {a.barAmount > 0 ? ` + бар ${formatUZS(a.barAmount)}` : ''}
          </div>
          {a.paidAmount > 0 && (
            <div className="mt-0.5 text-[12px] whitespace-nowrap text-money-in @max-[291px]:whitespace-normal [&_b]:text-money-debt">
              внесено {formatUZS(a.paidAmount)}
              {left > 0 ? <> · <b>осталось {formatUZS(left)}</b></> : ' · оплачено'}
            </div>
          )}
        </div>
      </div>

      {long.forgotten && !live.timeUp && (
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-money-debt">
          <Icon name="alert" size={16} /> {long.overDay ? 'Занята больше суток' : 'Открыта дольше 6 часов'} — проверьте, не забыли ли закрыть
        </div>
      )}

      <div className="flex flex-wrap gap-2 [&_[data-slot=button]]:min-w-max [&_[data-slot=button]]:flex-auto">
        {canPause && (
          <Button
            tone={live.paused ? 'primary' : 'secondary'}
            size="sm"
            icon={live.paused ? 'play' : 'pause'}
            onClick={() => onPause(station)}
            title={live.paused ? 'Продолжить отсчёт времени' : 'Остановить отсчёт времени'}
          >
            {live.paused ? 'Продолжить' : 'Пауза'}
          </Button>
        )}
        {limited && can('session.start') && (
          <Button tone="secondary" size="sm" onClick={() => onExtend(station)}>
            +30 мин
          </Button>
        )}
        {hasModule('bar') && can('bar.sell') && (
          <Button tone="secondary" size="sm" icon="cup" onClick={() => onBar(station)}>
            Бар
          </Button>
        )}
        {can('session.close') && (
          <Button tone="danger" size="sm" icon="stop" onClick={() => onClose(station)}>
            Закрыть
          </Button>
        )}
      </div>
    </div>
  );
}
