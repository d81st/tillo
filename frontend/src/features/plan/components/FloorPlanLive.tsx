import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { liveSession } from '../../stations';
import { formatClock, formatNumber, formatTime, formatUZS } from '../../../shared/format';
import { signalTimeUp } from '../../../shared/summary';
import { useToast } from '../../../shared/ui';
import type { Booking } from '../../../shared/types';
import type { PlanFloor, PlanPlacement } from '../plan.types';
import type { Station } from '../../stations';
import { cn } from '@/lib/utils';
import { FloorBase, ItemShape, OuterWall, PlanDefs, RoomShape, StationShape, type MapStatus } from './PlanShapes';

export type MapMode = 'live' | 'heat';

interface View {
  status: MapStatus;
  time: string;
  sub: string;
  frac: number;
}

const STATUS_LABEL: Record<MapStatus, string> = {
  free: 'Свободен',
  soon: 'Скоро бронь',
  busy: 'Идёт игра',
  ending: 'Скоро конец',
  up: 'Время вышло',
  paused: 'Пауза',
};

/** Цвета статусов — те же, что у столов на плане (plan.css: --c) */
const STATUS_BG: Record<MapStatus, string> = {
  free: 'bg-money-in',
  soon: 'bg-money-debt',
  busy: 'bg-primary',
  ending: 'bg-primary',
  up: 'bg-money-out',
  paused: 'bg-pause',
};
const STATUS_TEXT: Record<MapStatus, string> = {
  free: 'text-money-in',
  soon: 'text-money-debt',
  busy: 'text-primary',
  ending: 'text-primary',
  up: 'text-money-out',
  paused: 'text-pause',
};
const swatch = 'mr-1.5 inline-block size-3 rounded-[4px]';
/** Рамка плана; класс pl-box в светлой теме включает тёмные токены (plan.css) */
export const planBox = 'pl-box relative overflow-auto rounded-lg border border-border bg-background';

/** Ближайшая бронь точки, если клиент придёт в ближайшие 30 минут или уже ждём */
function soonBooking(st: Station, bookings: Booking[], now: number): Booking | null {
  const b = bookings
    .filter((x) => x.stationId === st.id)
    .sort((x, y) => x.startsAt.localeCompare(y.startsAt))[0];
  if (!b) return null;
  return b.waiting || new Date(b.startsAt).getTime() - now <= 30 * 60000 ? b : null;
}

export function stationView(st: Station, now: number, bookings: Booking[]): View {
  const a = st.activeSession;
  if (!a) {
    const b = soonBooking(st, bookings, now);
    if (b) return { status: 'soon', time: `бронь ${formatTime(b.startsAt)}`, sub: b.customerName, frac: 1 };
    return { status: 'free', time: `${formatNumber(st.hourlyRate)}/ч`, sub: 'свободен', frac: 0 };
  }
  const live = liveSession(a, now);
  const rem = live.remainingSeconds;
  const limited = rem !== null;
  const time = limited ? (live.timeUp ? `+${formatClock(-rem)}` : formatClock(rem)) : formatClock(live.billableSeconds);
  const status: MapStatus = live.paused ? 'paused' : live.timeUp ? 'up' : live.warn ? 'ending' : 'busy';
  const frac = limited && a.plannedMinutes ? Math.max(0, Math.min(1, rem / (a.plannedMinutes * 60))) : 1;
  const who = a.customerName || '';
  const sub = live.paused ? (who ? `пауза · ${who}` : 'пауза') : who || (limited ? '' : 'без лимита');
  return { status, time, sub, frac };
}

const shortMoney = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2).replace('.', ',')} млн` : `${Math.round(n / 1000)} тыс`);

/**
 * Живая карта этажа: цвет стола — его состояние, контур — оставшееся время.
 * Клик открывает то же окно, что и карточка; занятый стол можно перетащить на свободный — игра переедет.
 */
export default function FloorPlanLive({
  floor,
  placements,
  stations,
  now,
  bookings,
  mode,
  heat,
  canMove,
  onOpen,
  onMove,
}: {
  floor: PlanFloor;
  placements: PlanPlacement[];
  stations: Map<number, Station>;
  now: number;
  bookings: Booking[];
  mode: MapMode;
  /** Выручка точек за период — для тепловой карты */
  heat?: Record<number, number> | null;
  canMove: boolean;
  onOpen: (st: Station) => void;
  onMove: (from: Station, to: Station) => void;
}) {
  const uid = `pl${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const toast = useToast();
  const svgRef = useRef<SVGSVGElement>(null);
  const press = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const [ghost, setGhost] = useState<{ id: number; x: number; y: number } | null>(null);
  const [tip, setTip] = useState<{ id: number; x: number; y: number } | null>(null);

  const shown = placements.filter((p) => stations.has(p.stationId));
  const heatMax = Math.max(1, ...shown.map((p) => heat?.[p.stationId] ?? 0));

  // Сигнал «время вышло» — как у карточек: звук, вибрация и уведомление один раз на сессию
  useEffect(() => {
    for (const p of shown) {
      const st = stations.get(p.stationId);
      const a = st?.activeSession;
      if (st && a && liveSession(a, now).timeUp) signalTimeUp(a.id, st.name, toast.error);
    }
  });

  const point = (e: ReactPointerEvent) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM()!.inverse());
  };
  const draggable = (id: number) => canMove && mode === 'live' && !!stations.get(id)?.activeSession;

  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const el = (e.target as Element).closest('[data-st]');
    if (!el) return;
    const p = point(e);
    press.current = { id: Number(el.getAttribute('data-st')), x: p.x, y: p.y, moved: false };
    setTip(null);
    if (draggable(press.current.id)) svgRef.current?.setPointerCapture(e.pointerId);
  };
  const onMoveEv = (e: ReactPointerEvent<SVGSVGElement>) => {
    const pr = press.current;
    if (!pr) {
      if (e.pointerType !== 'mouse') return;
      const el = (e.target as Element).closest('[data-st]');
      setTip(el ? { id: Number(el.getAttribute('data-st')), x: e.clientX, y: e.clientY } : null);
      return;
    }
    const p = point(e);
    if (!pr.moved && Math.hypot(p.x - pr.x, p.y - pr.y) > 0.3) pr.moved = true;
    if (pr.moved && draggable(pr.id)) setGhost({ id: pr.id, x: p.x, y: p.y });
  };
  const onUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const pr = press.current;
    press.current = null;
    setGhost(null);
    if (!pr) return;
    const from = stations.get(pr.id);
    if (!from) return;
    if (!pr.moved) {
      onOpen(from);
      return;
    }
    if (!draggable(pr.id)) return;
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-st]');
    const to = target ? stations.get(Number(target.getAttribute('data-st'))) : undefined;
    if (!to || to.id === from.id) return;
    if (to.activeSession) {
      toast.error(`«${to.name}» занят — перенести можно только на свободный стол`);
      return;
    }
    onMove(from, to);
  };

  const tipStation = tip ? stations.get(tip.id) : undefined;
  const ghostSt = ghost ? shown.find((p) => p.stationId === ghost.id) : undefined;

  return (
    <div className={planBox}>
      <svg
        ref={svgRef}
        className={`pl-svg pl-live ${mode === 'heat' ? 'pl-heat' : ''} ${ghost ? 'pl-dragging' : ''}`}
        viewBox={`-0.7 -0.7 ${floor.w + 1.4} ${floor.h + 1.4}`}
        // Маленький этаж (одна комната) помещается в ширину телефона целиком, большой — прокручивается
        style={{ ['--pl-min-w' as string]: `${Math.min(560, Math.round((floor.w + 1.4) * 28))}px` }}
        role="img"
        aria-label={`План: ${floor.name}`}
        onPointerDown={onDown}
        onPointerMove={onMoveEv}
        onPointerUp={onUp}
        onPointerCancel={() => {
          press.current = null;
          setGhost(null);
        }}
        onPointerLeave={() => !press.current && setTip(null)}
      >
        <PlanDefs uid={uid} />
        <FloorBase floor={floor} uid={uid} />
        {floor.rooms.map((r) => (
          <RoomShape key={r.id} room={r} />
        ))}
        <OuterWall floor={floor} />
        {floor.items.map((it) => (
          <ItemShape key={it.id} item={it} />
        ))}
        {shown.map((p) => {
          const st = stations.get(p.stationId)!;
          const v = stationView(st, now, bookings);
          const rev = heat?.[st.id] ?? 0;
          const dropTarget = ghost && ghost.id !== st.id;
          return (
            <StationShape
              key={p.stationId}
              stationId={st.id}
              rect={p}
              rot={p.rot}
              pool={st.icon === 'billiard'}
              name={st.name}
              time={mode === 'heat' ? shortMoney(rev) : v.time}
              sub={mode === 'heat' ? 'за 7 дней' : v.sub}
              frac={mode === 'heat' ? 0 : v.frac}
              status={v.status}
              uid={uid}
              heat={mode === 'heat' ? rev / heatMax : null}
              className={dropTarget ? (st.activeSession ? 'pl-dim' : 'pl-drop') : ghost?.id === st.id ? 'pl-lifted' : ''}
            />
          );
        })}
        {ghost && ghostSt && (
          <g className="pl-ghost" transform={`translate(${ghost.x - ghostSt.w / 2} ${ghost.y - ghostSt.h / 2})`}>
            <rect width={ghostSt.w} height={ghostSt.h} rx={0.3} />
            <text x={ghostSt.w / 2} y={ghostSt.h / 2 + 0.2}>
              {stations.get(ghost.id)?.name}
            </text>
          </g>
        )}
      </svg>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-muted-foreground in-data-[theme=light]:[--faint:#8a93a4] in-data-[theme=light]:[--muted:#5a6476] in-data-[theme=light]:[--text:#131a25] [&>span]:inline-flex [&>span]:items-center">
        {mode === 'heat' ? (
          <>
            <span>Меньше</span>
            <i className="inline-block h-2.5 w-[120px] rounded-[99px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--debt)_10%,var(--surface)),var(--debt))]" />
            <span>больше выручки за 7 дней</span>
          </>
        ) : (
          <>
            <span><i className={cn(swatch, STATUS_BG.free)} />Свободен</span>
            <span><i className={cn(swatch, STATUS_BG.busy)} />Идёт игра</span>
            <span><i className={cn(swatch, STATUS_BG.up)} />Время вышло</span>
            <span><i className={cn(swatch, STATUS_BG.paused)} />Пауза</span>
            <span><i className={cn(swatch, STATUS_BG.soon)} />Скоро бронь</span>
            <span className="ml-auto text-faint">
              Контур стола — оставшееся время.{canMove ? ' Занятый стол можно перетащить на свободный.' : ''}
            </span>
          </>
        )}
      </div>
      {tip && tipStation && <MapTip st={tipStation} x={tip.x} y={tip.y} now={now} bookings={bookings} mode={mode} revenue={heat?.[tipStation.id] ?? 0} />}
    </div>
  );
}

const tipRow = 'flex justify-between gap-3 text-muted-foreground [&>span:last-child]:text-right [&>span:last-child]:font-bold [&>span:last-child]:text-foreground [&>span:last-child]:tabular-nums';

function MapTip({ st, x, y, now, bookings, mode, revenue }: { st: Station; x: number; y: number; now: number; bookings: Booking[]; mode: MapMode; revenue: number }) {
  const v = stationView(st, now, bookings);
  const a = st.activeSession;
  const live = a ? liveSession(a, now) : null;
  const left = Math.min(x + 16, window.innerWidth - 270);
  const top = Math.min(y + 16, window.innerHeight - 170);
  const next = bookings.filter((b) => b.stationId === st.id).sort((p, q) => p.startsAt.localeCompare(q.startsAt))[0];
  return (
    <div
      className="pointer-events-none fixed z-60 flex max-w-[260px] min-w-[200px] flex-col gap-[3px] rounded-[12px] border border-border-strong bg-surface-3 px-3 py-2.5 text-[13px] shadow-[var(--shadow)]"
      style={{ left, top }}
      role="tooltip"
    >
      <div className="mb-0.5 flex items-center justify-between gap-2.5">
        <b>{st.name}</b>
        <span className={cn('text-[11px] font-extrabold tracking-[0.03em] uppercase', STATUS_TEXT[v.status])}>{STATUS_LABEL[v.status]}</span>
      </div>
      {mode === 'heat' ? (
        <div className={tipRow}>
          <span>Выручка за 7 дней</span>
          <span>{formatUZS(revenue)}</span>
        </div>
      ) : a && live ? (
        <>
          {a.customerName && (
            <div className={tipRow}>
              <span>Клиент</span>
              <span>{a.customerName}</span>
            </div>
          )}
          <div className={tipRow}>
            <span>Начало</span>
            <span>{formatTime(a.startedAt)}</span>
          </div>
          <div className={tipRow}>
            <span>Сыграно</span>
            <span>{formatClock(live.billableSeconds)}</span>
          </div>
          <div className={tipRow}>
            <span>Сейчас к оплате</span>
            <span>{formatUZS(live.totalAmount)}</span>
          </div>
        </>
      ) : (
        <>
          <div className={tipRow}>
            <span>Цена</span>
            <span>{formatUZS(st.hourlyRate)}/ч</span>
          </div>
          {next && (
            <div className={tipRow}>
              <span>Бронь</span>
              <span>
                {formatTime(next.startsAt)} · {next.customerName}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
