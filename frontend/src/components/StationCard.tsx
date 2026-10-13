import { useEffect } from 'react';
import { useAuth } from '../shared/auth';
import { liveSession } from '../shared/billing';
import { formatClock, formatDuration, formatTime, formatUZS } from '../shared/format';
import { Icon, stationIcon } from '../shared/icons';
import { signalTimeUp, useSummary } from '../shared/summary';
import { Badge, Button, useToast } from '../shared/ui';
import type { Booking, Station } from '../shared/types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Ближайшая бронь точки: время, клиент; красным — если клиент уже должен быть, жёлтым — скоро */
function BookingChip({ b, now, busy }: { b: Booking; now: number; busy: boolean }) {
  const left = Math.floor((new Date(b.startsAt).getTime() - now) / 60000);
  const cls = b.waiting || (busy && left <= 30) ? 'is-now' : left <= 60 ? 'is-soon' : '';
  return (
    <div className={`booking-chip ${cls}`}>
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
export default function StationCard({ station, now, compact, onStart, onOpen, onClose, onExtend, onBar, onPause }: Props) {
  const { can, user, hasModule } = useAuth();
  const toast = useToast();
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
    return (
      <div className={`st-card ${compact ? 'st-compact' : ''}`}>
        <div className="st-head">
          <div className="st-icon">
            <Icon name={stationIcon(station.icon)} size={24} />
          </div>
          <div className="grow">
            <div className="st-name">{station.name}</div>
            <div className="st-meta">
              {station.zone && <span className="st-zone">{station.zone} · </span>}
              <span className="nowrap">{formatUZS(station.hourlyRate)}/час</span>
              {station.groupEnabled && station.groupRate ? <span className="nowrap"> · 3+ чел: {formatUZS(station.groupRate)}</span> : ''}
            </div>
          </div>
          <Badge tone="success">Свободен</Badge>
        </div>
        {nextBooking && <BookingChip b={nextBooking} now={now} busy={false} />}
        <div className="st-free-note">{idleMin !== null && idleMin >= 1 ? `Свободен ${formatDuration(idleMin)}` : 'Свободен'}</div>
        {can('session.start') && (
          <Button tone="success" icon="play" block onClick={() => onStart(station)}>
            Старт
          </Button>
        )}
      </div>
    );
  }

  const state = live.paused ? 'is-paused' : live.timeUp ? 'is-up' : live.warn ? 'is-warn' : 'is-busy';
  const limited = live.remainingSeconds !== null;
  const isOwner = user?.role === 'owner';
  const canPause = !isOwner && (can('session.start') || can('session.close'));
  /** Сколько клиент ещё должен доплатить: итог минус предоплата и долг */
  const left = Math.max(0, live.totalAmount - a.paidAmount - a.debtAmount);
  const pausedMin = a.pausedAt ? Math.max(0, Math.floor((now - new Date(a.pausedAt).getTime()) / 60000)) : 0;
  const timerValue = limited && !live.timeUp ? live.remainingSeconds! : limited ? -live.remainingSeconds! : live.billableSeconds;

  return (
    <div className={`st-card ${state} ${compact ? 'st-compact' : ''}`}>
      <div className="st-head">
        <div className="st-icon">
          <Icon name={stationIcon(station.icon)} size={24} />
        </div>
        <div className="grow">
          <div className="st-name">{station.name}</div>
          <div className="st-meta">
            <span className="nowrap">{formatUZS(a.hourlyRate)}/час</span>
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
        <div className="st-paused" role="status">
          <Icon name="pause" size={16} />
          <span>
            Пауза с {formatTime(a.pausedAt!)} · {pausedMin < 1 ? 'только что' : formatDuration(pausedMin)} — время не идёт
          </span>
        </div>
      )}

      <div className="st-body" onClick={() => onOpen(station)} role="button" tabIndex={0} aria-label={`Открыть сессию ${station.name}`}>
        <div>
          <div className={`st-timer ${live.timeUp ? 'up' : live.warn ? 'warn' : ''}`}>
            {live.timeUp ? '+' : ''}
            {formatClock(timerValue)}
          </div>
          <div className="st-timer-cap">
            {live.paused ? 'остановлено · ' : ''}
            {a.lateMinutes > 0 ? `с опозданием ${a.lateMinutes} мин · ` : ''}
            {limited ? (live.timeUp ? 'сверх лимита' : `осталось из ${formatDuration(a.plannedMinutes ?? 0)}`) : 'без лимита'}
            {a.packageName ? ` · ${a.packageName}` : ''}
          </div>
        </div>
        <div className="st-sum">
          <div className="st-sum-total">{formatUZS(live.totalAmount)}</div>
          <div className="st-sum-parts">
            время {formatUZS(live.timeAmount)}
            {a.barAmount > 0 ? ` + бар ${formatUZS(a.barAmount)}` : ''}
          </div>
          {a.paidAmount > 0 && (
            <div className="st-paid">
              внесено {formatUZS(a.paidAmount)}
              {left > 0 ? <> · <b>осталось {formatUZS(left)}</b></> : ' · оплачено'}
            </div>
          )}
        </div>
      </div>

      {now - new Date(a.startedAt).getTime() > DAY_MS && (
        <div className="st-long">
          <Icon name="alert" size={16} /> Занята больше суток — проверьте, не забыли ли закрыть
        </div>
      )}

      <div className="st-actions">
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
          <Button tone="danger" size="sm" icon={isOwner ? 'alert' : 'stop'} onClick={() => onClose(station)}>
            {isOwner ? 'Аварийно' : 'Закрыть'}
          </Button>
        )}
      </div>
    </div>
  );
}
