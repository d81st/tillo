/** @jsxImportSource solid-js */
import { createEffect, createSignal, createUniqueId, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatClock, formatTime, formatUZS } from '../../../../shared/format';
import type { Booking } from '../../../../shared/types';
import { signalTimeUp } from '../../../../shared/timeup';
import { useToast } from '../../../../solid/shared/ui';
// Не через вход раздела: карта сама входит в «stations», вход замкнул бы круг загрузки
import { liveSession } from '../../stations/stations.billing';
import type { Station } from '../../stations/stations.types';
import type { PlanFloor, PlanPlacement } from '../plan.types';
import { planBox, type MapStatus } from './plan.shapes';
import { FloorBase, ItemShape, OuterWall, PlanDefs, RoomShape, StationShape } from './PlanShapes.solid';
import { stationView } from './station-view';

export type MapMode = 'live' | 'heat';

const STATUS_LABEL: Record<MapStatus, string> = {
  free: 'Свободен',
  soon: 'Скоро бронь',
  busy: 'Идёт игра',
  ending: 'Скоро конец',
  up: 'Время вышло',
  paused: 'Пауза',
};
/** Цвета статусов — те же, что у столов на плане (plan.css: --c) */
const STATUS_BG: Record<MapStatus, string> = { free: 'bg-money-in', soon: 'bg-money-debt', busy: 'bg-primary', ending: 'bg-primary', up: 'bg-money-out', paused: 'bg-pause' };
const STATUS_TEXT: Record<MapStatus, string> = { free: 'text-money-in', soon: 'text-money-debt', busy: 'text-primary', ending: 'text-primary', up: 'text-money-out', paused: 'text-pause' };
const swatch = 'mr-1.5 inline-block size-3 rounded-[4px]';

const shortMoney = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2).replace('.', ',')} млн` : `${Math.round(n / 1000)} тыс`);

/**
 * Живая карта этажа (как FloorPlanLive.tsx): цвет стола — его состояние, контур — оставшееся время. Нажатие открывает
 * то же окно, что и карточка; занятый стол можно перетащить на свободный — игра переедет.
 */
export default function FloorPlanLive(props: {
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
  const uid = `pl${createUniqueId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const toast = useToast();
  let svg!: SVGSVGElement;
  let press: { id: number; x: number; y: number; moved: boolean } | null = null;
  const [ghost, setGhost] = createSignal<{ id: number; x: number; y: number } | null>(null);
  const [tip, setTip] = createSignal<{ id: number; x: number; y: number } | null>(null);

  const shown = () => props.placements.filter((p) => props.stations.has(p.stationId));
  const heatMax = () => Math.max(1, ...shown().map((p) => props.heat?.[p.stationId] ?? 0));

  // Сигнал «время вышло» — как у карточек: звук, вибрация и уведомление один раз на сессию
  createEffect(() => {
    for (const p of shown()) {
      const st = props.stations.get(p.stationId);
      const a = st?.activeSession;
      if (st && a && liveSession(a, props.now).timeUp) signalTimeUp(a.id, st.name, toast.error);
    }
  });

  const point = (e: PointerEvent) => {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM()!.inverse());
  };
  const draggable = (id: number) => props.canMove && props.mode === 'live' && !!props.stations.get(id)?.activeSession;
  const stOf = (el: Element | null) => (el as Element | null)?.closest?.('[data-st]');

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const el = stOf(e.target as Element);
    if (!el) return;
    const p = point(e);
    press = { id: Number(el.getAttribute('data-st')), x: p.x, y: p.y, moved: false };
    setTip(null);
    if (draggable(press.id)) svg.setPointerCapture(e.pointerId);
  };
  const onMoveEv = (e: PointerEvent) => {
    const pr = press;
    if (!pr) {
      if (e.pointerType !== 'mouse') return;
      const el = stOf(e.target as Element);
      setTip(el ? { id: Number(el.getAttribute('data-st')), x: e.clientX, y: e.clientY } : null);
      return;
    }
    const p = point(e);
    if (!pr.moved && Math.hypot(p.x - pr.x, p.y - pr.y) > 0.3) pr.moved = true;
    if (pr.moved && draggable(pr.id)) setGhost({ id: pr.id, x: p.x, y: p.y });
  };
  const onUp = (e: PointerEvent) => {
    const pr = press;
    press = null;
    setGhost(null);
    if (!pr) return;
    const from = props.stations.get(pr.id);
    if (!from) return;
    if (!pr.moved) {
      props.onOpen(from);
      return;
    }
    if (!draggable(pr.id)) return;
    const target = stOf(document.elementFromPoint(e.clientX, e.clientY));
    const to = target ? props.stations.get(Number(target.getAttribute('data-st'))) : undefined;
    if (!to || to.id === from.id) return;
    if (to.activeSession) {
      toast.error(`«${to.name}» занят — перенести можно только на свободный стол`);
      return;
    }
    props.onMove(from, to);
  };

  const tipStation = () => {
    const t = tip();
    return t ? props.stations.get(t.id) : undefined;
  };
  const ghostSt = () => {
    const g = ghost();
    return g ? shown().find((p) => p.stationId === g.id) : undefined;
  };

  return (
    <div class={planBox}>
      <svg
        ref={svg}
        class={`pl-svg pl-live ${props.mode === 'heat' ? 'pl-heat' : ''} ${ghost() ? 'pl-dragging' : ''}`}
        viewBox={`-0.7 -0.7 ${props.floor.w + 1.4} ${props.floor.h + 1.4}`}
        // Маленький этаж (одна комната) помещается в ширину телефона целиком, большой — прокручивается
        style={{ '--pl-min-w': `${Math.min(560, Math.round((props.floor.w + 1.4) * 28))}px` }}
        role="img"
        aria-label={`План: ${props.floor.name}`}
        onPointerDown={onDown}
        onPointerMove={onMoveEv}
        onPointerUp={onUp}
        onPointerCancel={() => {
          press = null;
          setGhost(null);
        }}
        onPointerLeave={() => !press && setTip(null)}
      >
        <PlanDefs uid={uid} />
        <FloorBase floor={props.floor} uid={uid} />
        <For each={props.floor.rooms}>{(r) => <RoomShape room={r} />}</For>
        <OuterWall floor={props.floor} />
        <For each={props.floor.items}>{(it) => <ItemShape item={it} />}</For>
        <For each={shown()}>
          {(p) => {
            const st = () => props.stations.get(p.stationId)!;
            const v = () => stationView(st(), props.now, props.bookings);
            const rev = () => props.heat?.[p.stationId] ?? 0;
            const heat = () => props.mode === 'heat';
            const cls = () => {
              const g = ghost();
              if (g && g.id !== p.stationId) return st().activeSession ? 'pl-dim' : 'pl-drop';
              return g?.id === p.stationId ? 'pl-lifted' : '';
            };
            return (
              <StationShape
                stationId={p.stationId}
                rect={p}
                rot={p.rot}
                pool={st().icon === 'billiard'}
                name={st().name}
                time={heat() ? shortMoney(rev()) : v().time}
                sub={heat() ? 'за 7 дней' : v().sub}
                frac={heat() ? 0 : v().frac}
                status={v().status}
                uid={uid}
                heat={heat() ? rev() / heatMax() : null}
                class={cls()}
              />
            );
          }}
        </For>
        <Show when={ghost() && ghostSt()}>
          <g class="pl-ghost" transform={`translate(${ghost()!.x - ghostSt()!.w / 2} ${ghost()!.y - ghostSt()!.h / 2})`}>
            <rect width={ghostSt()!.w} height={ghostSt()!.h} rx={0.3} />
            <text x={ghostSt()!.w / 2} y={ghostSt()!.h / 2 + 0.2}>
              {props.stations.get(ghost()!.id)?.name}
            </text>
          </g>
        </Show>
      </svg>
      <div class="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-muted-foreground in-data-[theme=light]:[--faint:#8a93a4] in-data-[theme=light]:[--muted:#5a6476] in-data-[theme=light]:[--text:#131a25] [&>span]:inline-flex [&>span]:items-center">
        <Show
          when={props.mode === 'heat'}
          fallback={
            <>
              <span>
                <i class={cn(swatch, STATUS_BG.free)} />
                Свободен
              </span>
              <span>
                <i class={cn(swatch, STATUS_BG.busy)} />
                Идёт игра
              </span>
              <span>
                <i class={cn(swatch, STATUS_BG.up)} />
                Время вышло
              </span>
              <span>
                <i class={cn(swatch, STATUS_BG.paused)} />
                Пауза
              </span>
              <span>
                <i class={cn(swatch, STATUS_BG.soon)} />
                Скоро бронь
              </span>
              <span class="ml-auto text-faint">Контур стола — оставшееся время.{props.canMove ? ' Занятый стол можно перетащить на свободный.' : ''}</span>
            </>
          }
        >
          <span>Меньше</span>
          <i class="inline-block h-2.5 w-[120px] rounded-[99px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--debt)_10%,var(--surface)),var(--debt))]" />
          <span>больше выручки за 7 дней</span>
        </Show>
      </div>
      <Show when={tip() && tipStation()}>
        <MapTip st={tipStation()!} x={tip()!.x} y={tip()!.y} now={props.now} bookings={props.bookings} mode={props.mode} revenue={props.heat?.[tipStation()!.id] ?? 0} />
      </Show>
    </div>
  );
}

const tipRow = 'flex justify-between gap-3 text-muted-foreground [&>span:last-child]:text-right [&>span:last-child]:font-bold [&>span:last-child]:text-foreground [&>span:last-child]:tabular-nums';

function MapTip(props: { st: Station; x: number; y: number; now: number; bookings: Booking[]; mode: MapMode; revenue: number }) {
  const v = () => stationView(props.st, props.now, props.bookings);
  const a = () => props.st.activeSession;
  const live = () => (a() ? liveSession(a()!, props.now) : null);
  const next = () => props.bookings.filter((b) => b.stationId === props.st.id).sort((p, q) => p.startsAt.localeCompare(q.startsAt))[0];
  return (
    <div
      class="pointer-events-none fixed z-60 flex max-w-[260px] min-w-[200px] flex-col gap-[3px] rounded-[12px] border border-border-strong bg-surface-3 px-3 py-2.5 text-[13px] shadow-[var(--shadow)]"
      style={{ left: `${Math.min(props.x + 16, window.innerWidth - 270)}px`, top: `${Math.min(props.y + 16, window.innerHeight - 170)}px` }}
      role="tooltip"
    >
      <div class="mb-0.5 flex items-center justify-between gap-2.5">
        <b>{props.st.name}</b>
        <span class={cn('text-[11px] font-extrabold tracking-[0.03em] uppercase', STATUS_TEXT[v().status])}>{STATUS_LABEL[v().status]}</span>
      </div>
      <Show
        when={props.mode !== 'heat'}
        fallback={
          <div class={tipRow}>
            <span>Выручка за 7 дней</span>
            <span>{formatUZS(props.revenue)}</span>
          </div>
        }
      >
        <Show
          when={a() && live()}
          fallback={
            <>
              <div class={tipRow}>
                <span>Цена</span>
                <span>{formatUZS(props.st.hourlyRate)}/ч</span>
              </div>
              <Show when={next()}>
                <div class={tipRow}>
                  <span>Бронь</span>
                  <span>
                    {formatTime(next()!.startsAt)} · {next()!.customerName}
                  </span>
                </div>
              </Show>
            </>
          }
        >
          <Show when={a()!.customerName}>
            <div class={tipRow}>
              <span>Клиент</span>
              <span>{a()!.customerName}</span>
            </div>
          </Show>
          <div class={tipRow}>
            <span>Начало</span>
            <span>{formatTime(a()!.startedAt)}</span>
          </div>
          <div class={tipRow}>
            <span>Сыграно</span>
            <span>{formatClock(live()!.billableSeconds)}</span>
          </div>
          <div class={tipRow}>
            <span>Сейчас к оплате</span>
            <span>{formatUZS(live()!.totalAmount)}</span>
          </div>
        </Show>
      </Show>
    </div>
  );
}
