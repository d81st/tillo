/** @jsxImportSource solid-js */
import { For, Show, type JSX } from 'solid-js';
import type { PlanFloor, PlanItem, PlanRect, PlanRoom } from '../plan.types';
import { fitFont, type MapStatus } from './plan.shapes';

/**
 * Детали плана зала в метрах (как PlanShapes.tsx): 1 единица SVG = 1 м, сетка — по метру.
 * Одни и те же фигуры рисуют живую карту и редактор.
 */

export function PlanDefs(props: { uid: string }) {
  return (
    <defs>
      <pattern id={`${props.uid}-grid`} width="1" height="1" patternUnits="userSpaceOnUse">
        <path class="pl-grid" d="M1 0H0V1" />
      </pattern>
      <pattern id={`${props.uid}-hatch`} width=".5" height=".5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect class="pl-hatch-line" width=".2" height=".5" />
      </pattern>
    </defs>
  );
}

/** Пол этажа: фон и сетка по метру */
export function FloorBase(props: { floor: Pick<PlanFloor, 'w' | 'h'>; uid: string }) {
  return (
    <>
      <rect class="pl-floor" x={0} y={0} width={props.floor.w} height={props.floor.h} />
      <rect x={0} y={0} width={props.floor.w} height={props.floor.h} fill={`url(#${props.uid}-grid)`} pointer-events="none" />
    </>
  );
}

export function OuterWall(props: { floor: Pick<PlanFloor, 'w' | 'h'> }) {
  return <rect class="pl-outer" x={0} y={0} width={props.floor.w} height={props.floor.h} pointer-events="none" />;
}

export function RoomShape(props: { room: PlanRoom }) {
  const r = () => props.room;
  const label = () => r().name.toUpperCase();
  return (
    <g data-room={r().id}>
      <rect class={`pl-room pl-room-${r().type}`} x={r().x} y={r().y} width={r().w} height={r().h} />
      <Show when={label()}>
        <text class="pl-room-label" x={r().x + 0.35} y={r().y + 0.72} style={{ 'font-size': `${fitFont(label(), r().w - 0.6, 0.4, 0.72)}px` }}>
          {label()}
        </text>
      </Show>
    </g>
  );
}

function DoorBody(props: { item: PlanItem }) {
  const it = () => props.item;
  const vertical = () => it().h >= it().w;
  return (
    <>
      <Show
        when={vertical()}
        fallback={(() => {
          const cy = () => it().y + it().h / 2;
          return (
            <>
              <rect class="pl-door-gap" x={it().x} y={it().y - 0.15} width={it().w} height={it().h + 0.3} />
              <path class="pl-door-swing" d={`M${it().x} ${cy()} L${it().x} ${cy() - it().w} A${it().w} ${it().w} 0 0 1 ${it().x + it().w} ${cy()}`} />
              <Show when={it().label}>
                <text class="pl-door-label" x={it().x + it().w / 2} y={it().y + it().h + 0.7} text-anchor="middle">
                  {it().label}
                </text>
              </Show>
            </>
          );
        })()}
      >
        {(() => {
          const cx = () => it().x + it().w / 2;
          return (
            <>
              <rect class="pl-door-gap" x={it().x - 0.15} y={it().y} width={it().w + 0.3} height={it().h} />
              <path class="pl-door-swing" d={`M${cx()} ${it().y} L${cx() - it().h} ${it().y} A${it().h} ${it().h} 0 0 0 ${cx()} ${it().y + it().h}`} />
              <Show when={it().label}>
                <text class="pl-door-label" x={it().x - it().h - 0.25} y={it().y + it().h / 2 + 0.15} text-anchor="end">
                  {it().label} →
                </text>
              </Show>
            </>
          );
        })()}
      </Show>
      {/* Невидимая подложка, чтобы тонкую дверь было удобно схватить мышкой */}
      <rect x={it().x - 0.25} y={it().y - 0.25} width={it().w + 0.5} height={it().h + 0.5} fill="transparent" />
    </>
  );
}

function StairsBody(props: { item: PlanItem }) {
  const it = () => props.item;
  const n = () => Math.max(2, Math.floor(Math.max(it().w, it().h) / 0.45));
  return (
    <>
      <rect class="pl-item-box" x={it().x} y={it().y} width={it().w} height={it().h} rx={0.1} />
      <For each={Array.from({ length: n() - 1 }, (_, i) => i)}>
        {(i) =>
          it().w >= it().h ? (
            <line class="pl-stairs-line" x1={it().x + ((i + 1) * it().w) / n()} y1={it().y} x2={it().x + ((i + 1) * it().w) / n()} y2={it().y + it().h} />
          ) : (
            <line class="pl-stairs-line" x1={it().x} y1={it().y + ((i + 1) * it().h) / n()} x2={it().x + it().w} y2={it().y + ((i + 1) * it().h) / n()} />
          )
        }
      </For>
    </>
  );
}

function BoxBody(props: { item: PlanItem }) {
  const it = () => props.item;
  const vertical = () => it().h > it().w;
  const cx = () => it().x + it().w / 2;
  const cy = () => it().y + it().h / 2;
  return (
    <>
      <rect class="pl-item-box" x={it().x} y={it().y} width={it().w} height={it().h} rx={0.15} />
      <Show when={it().label}>
        <text
          class="pl-item-text"
          x={cx()}
          y={cy()}
          transform={vertical() ? `rotate(-90 ${cx()} ${cy()})` : undefined}
          style={{ 'font-size': `${fitFont(it().label, (vertical() ? it().h : it().w) - 0.3, 0.4)}px` }}
        >
          {it().label}
        </text>
      </Show>
    </>
  );
}

export function ItemShape(props: { item: PlanItem }) {
  return (
    <g class={`pl-item pl-item-${props.item.kind}`} data-item={props.item.id}>
      {props.item.kind === 'door' ? <DoorBody item={props.item} /> : props.item.kind === 'stairs' ? <StairsBody item={props.item} /> : <BoxBody item={props.item} />}
    </g>
  );
}

/**
 * Стол на плане: бильярдный стол с лузами или место с экраном и диваном. Контур стола убывает вместе с оставшимся временем.
 * Каждую секунду меняются только надписи и контур — сам стол не пересоздаётся.
 */
export function StationShape(props: {
  rect: PlanRect;
  rot: number;
  pool: boolean;
  name: string;
  time: string;
  sub: string;
  frac: number;
  status: MapStatus;
  uid: string;
  /** Тепловая карта: доля от самого доходного стола, 0..1 */
  heat?: number | null;
  class?: string;
  stationId: number;
}) {
  const w = () => props.rect.w;
  const h = () => props.rect.h;
  const perimeter = () => 2 * (w() + h());
  const inner = () => w() - 0.5;
  const cy = () => h() / 2;
  const pockets = () => {
    const ins = 0.32;
    return w() >= h()
      ? [[ins, ins], [w() / 2, ins], [w() - ins, ins], [ins, h() - ins], [w() / 2, h() - ins], [w() - ins, h() - ins]]
      : [[ins, ins], [ins, h() / 2], [ins, h() - ins], [w() - ins, ins], [w() - ins, h() / 2], [w() - ins, h() - ins]];
  };
  const tvSofa = () => {
    const r = ((props.rot % 4) + 4) % 4;
    const t = 0.24;
    return r === 0
      ? [[w() * 0.2, 0.14, w() * 0.6, t], [w() * 0.2, h() - 0.42, w() * 0.6, 0.28]]
      : r === 2
        ? [[w() * 0.2, h() - 0.14 - t, w() * 0.6, t], [w() * 0.2, 0.14, w() * 0.6, 0.28]]
        : r === 1
          ? [[w() - 0.14 - t, h() * 0.2, t, h() * 0.6], [0.14, h() * 0.2, 0.28, h() * 0.6]]
          : [[0.14, h() * 0.2, t, h() * 0.6], [w() - 0.42, h() * 0.2, 0.28, h() * 0.6]];
  };
  const style = (): JSX.CSSProperties | undefined => (props.heat != null ? { '--heat': `${Math.round(8 + 72 * props.heat)}%` } : undefined);
  return (
    <g class={`pl-st pl-${props.status} ${props.class ?? ''}`} data-st={props.stationId} transform={`translate(${props.rect.x} ${props.rect.y})`} style={style()}>
      <rect class="pl-st-body" width={w()} height={h()} rx={0.3} />
      <Show
        when={props.pool}
        fallback={
          <>
            <rect class="pl-tv" x={tvSofa()[0][0]} y={tvSofa()[0][1]} width={tvSofa()[0][2]} height={tvSofa()[0][3]} rx={0.06} />
            <rect class="pl-sofa" x={tvSofa()[1][0]} y={tvSofa()[1][1]} width={tvSofa()[1][2]} height={tvSofa()[1][3]} rx={0.12} />
          </>
        }
      >
        <rect class="pl-felt" x={0.32} y={0.32} width={w() - 0.64} height={h() - 0.64} rx={0.12} />
        <For each={pockets()}>{([cx, cyy]) => <circle class="pl-pocket" cx={cx} cy={cyy} r={0.17} />}</For>
      </Show>
      <rect class="pl-st-hatch" width={w()} height={h()} rx={0.3} fill={`url(#${props.uid}-hatch)`} />
      <path class="pl-st-prog" d={`M0 0H${w()}V${h()}H0Z`} stroke-dasharray={`${(perimeter() * props.frac).toFixed(2)} ${perimeter()}`} />
      <text class="pl-st-name" x={w() / 2} y={cy() - 0.14} style={{ 'font-size': `${fitFont(props.name, inner(), 0.6, 0.66)}px` }}>
        {props.name}
      </text>
      <Show when={props.time}>
        <text class="pl-st-time" x={w() / 2} y={cy() + 0.5} style={{ 'font-size': `${fitFont(props.time, inner(), 0.56, 0.62)}px` }}>
          {props.time}
        </text>
      </Show>
      <Show when={props.sub && h() >= 2.4}>
        <text class="pl-st-sub" x={w() / 2} y={cy() + 0.98} style={{ 'font-size': `${fitFont(props.sub, inner(), 0.36, 0.55)}px` }}>
          {props.sub}
        </text>
      </Show>
    </g>
  );
}
