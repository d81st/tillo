import type { CSSProperties, ReactNode } from 'react';
import type { PlanFloor, PlanItem, PlanItemKind, PlanRect, PlanRoom, RoomType } from '../../../shared/types';

/**
 * Детали плана зала в метрах: 1 единица SVG = 1 м, сетка — по метру.
 * Одни и те же фигуры рисуют и живую карту, и редактор.
 */

export const ROOM_LABELS: Record<RoomType, string> = {
  ps: 'PlayStation',
  pool: 'Бильярд',
  vip: 'VIP',
  service: 'Служебная',
  hall: 'Коридор / холл',
};
export const ITEM_LABELS: Record<PlanItemKind, string> = {
  door: 'Дверь',
  desk: 'Касса',
  counter: 'Барная стойка',
  stairs: 'Лестница',
};

/** Размер шрифта, при котором надпись влезает в ширину (k — средняя ширина буквы в долях кегля) */
export function fitFont(text: string, maxWidth: number, base: number, k = 0.6): number {
  if (!text) return base;
  return Math.max(0.2, Math.min(base, maxWidth / (text.length * k)));
}

export function PlanDefs({ uid }: { uid: string }) {
  return (
    <defs>
      <pattern id={`${uid}-grid`} width="1" height="1" patternUnits="userSpaceOnUse">
        <path className="pl-grid" d="M1 0H0V1" />
      </pattern>
      <pattern id={`${uid}-hatch`} width=".5" height=".5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect className="pl-hatch-line" width=".2" height=".5" />
      </pattern>
    </defs>
  );
}

/** Пол этажа: фон и сетка по метру */
export function FloorBase({ floor, uid }: { floor: Pick<PlanFloor, 'w' | 'h'>; uid: string }) {
  return (
    <>
      <rect className="pl-floor" x={0} y={0} width={floor.w} height={floor.h} />
      <rect x={0} y={0} width={floor.w} height={floor.h} fill={`url(#${uid}-grid)`} pointerEvents="none" />
    </>
  );
}

export function OuterWall({ floor }: { floor: Pick<PlanFloor, 'w' | 'h'> }) {
  return <rect className="pl-outer" x={0} y={0} width={floor.w} height={floor.h} pointerEvents="none" />;
}

export function RoomShape({ room }: { room: PlanRoom }) {
  const label = room.name.toUpperCase();
  return (
    <g data-room={room.id}>
      <rect className={`pl-room pl-room-${room.type}`} x={room.x} y={room.y} width={room.w} height={room.h} />
      {label && (
        <text className="pl-room-label" x={room.x + 0.35} y={room.y + 0.72} style={{ fontSize: fitFont(label, room.w - 0.6, 0.4, 0.72) }}>
          {label}
        </text>
      )}
    </g>
  );
}

export function ItemShape({ item }: { item: PlanItem }) {
  const { x, y, w, h } = item;
  let body: ReactNode;
  if (item.kind === 'door') {
    const vertical = h >= w;
    if (vertical) {
      const cx = x + w / 2;
      body = (
        <>
          <rect className="pl-door-gap" x={x - 0.15} y={y} width={w + 0.3} height={h} />
          <path className="pl-door-swing" d={`M${cx} ${y} L${cx - h} ${y} A${h} ${h} 0 0 0 ${cx} ${y + h}`} />
          {item.label && (
            <text className="pl-door-label" x={x - h - 0.25} y={y + h / 2 + 0.15} textAnchor="end">
              {item.label} →
            </text>
          )}
        </>
      );
    } else {
      const cy = y + h / 2;
      body = (
        <>
          <rect className="pl-door-gap" x={x} y={y - 0.15} width={w} height={h + 0.3} />
          <path className="pl-door-swing" d={`M${x} ${cy} L${x} ${cy - w} A${w} ${w} 0 0 1 ${x + w} ${cy}`} />
          {item.label && (
            <text className="pl-door-label" x={x + w / 2} y={y + h + 0.7} textAnchor="middle">
              {item.label}
            </text>
          )}
        </>
      );
    }
    // Невидимая подложка, чтобы тонкую дверь было удобно схватить мышкой
    body = (
      <>
        {body}
        <rect x={x - 0.25} y={y - 0.25} width={w + 0.5} height={h + 0.5} fill="transparent" />
      </>
    );
  } else if (item.kind === 'stairs') {
    const n = Math.max(2, Math.floor(Math.max(w, h) / 0.45));
    const steps = Array.from({ length: n - 1 }, (_, i) =>
      w >= h ? (
        <line key={i} className="pl-stairs-line" x1={x + ((i + 1) * w) / n} y1={y} x2={x + ((i + 1) * w) / n} y2={y + h} />
      ) : (
        <line key={i} className="pl-stairs-line" x1={x} y1={y + ((i + 1) * h) / n} x2={x + w} y2={y + ((i + 1) * h) / n} />
      ),
    );
    body = (
      <>
        <rect className="pl-item-box" x={x} y={y} width={w} height={h} rx={0.1} />
        {steps}
      </>
    );
  } else {
    const vertical = h > w;
    const label = item.label;
    body = (
      <>
        <rect className="pl-item-box" x={x} y={y} width={w} height={h} rx={0.15} />
        {label && (
          <text
            className="pl-item-text"
            x={x + w / 2}
            y={y + h / 2}
            transform={vertical ? `rotate(-90 ${x + w / 2} ${y + h / 2})` : undefined}
            style={{ fontSize: fitFont(label, (vertical ? h : w) - 0.3, 0.4) }}
          >
            {label}
          </text>
        )}
      </>
    );
  }
  return (
    <g className={`pl-item pl-item-${item.kind}`} data-item={item.id}>
      {body}
    </g>
  );
}

export type MapStatus = 'free' | 'soon' | 'busy' | 'ending' | 'up' | 'paused';

/**
 * Стол на плане: бильярдный стол с лузами или место с экраном и диваном.
 * Контур стола убывает вместе с оставшимся временем.
 */
export function StationShape({
  rect,
  rot,
  pool,
  name,
  time,
  sub,
  frac,
  status,
  uid,
  heat,
  className = '',
  stationId,
}: {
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
  className?: string;
  stationId: number;
}) {
  const { w, h } = rect;
  const perimeter = 2 * (w + h);
  let deco: ReactNode;
  if (pool) {
    const ins = 0.32;
    const pockets =
      w >= h
        ? [[ins, ins], [w / 2, ins], [w - ins, ins], [ins, h - ins], [w / 2, h - ins], [w - ins, h - ins]]
        : [[ins, ins], [ins, h / 2], [ins, h - ins], [w - ins, ins], [w - ins, h / 2], [w - ins, h - ins]];
    deco = (
      <>
        <rect className="pl-felt" x={ins} y={ins} width={w - 2 * ins} height={h - 2 * ins} rx={0.12} />
        {pockets.map(([cx, cy], i) => (
          <circle key={i} className="pl-pocket" cx={cx} cy={cy} r={0.17} />
        ))}
      </>
    );
  } else {
    const r = ((rot % 4) + 4) % 4;
    const t = 0.24;
    const [tv, sofa] =
      r === 0
        ? [[w * 0.2, 0.14, w * 0.6, t], [w * 0.2, h - 0.42, w * 0.6, 0.28]]
        : r === 2
          ? [[w * 0.2, h - 0.14 - t, w * 0.6, t], [w * 0.2, 0.14, w * 0.6, 0.28]]
          : r === 1
            ? [[w - 0.14 - t, h * 0.2, t, h * 0.6], [0.14, h * 0.2, 0.28, h * 0.6]]
            : [[0.14, h * 0.2, t, h * 0.6], [w - 0.42, h * 0.2, 0.28, h * 0.6]];
    deco = (
      <>
        <rect className="pl-tv" x={tv[0]} y={tv[1]} width={tv[2]} height={tv[3]} rx={0.06} />
        <rect className="pl-sofa" x={sofa[0]} y={sofa[1]} width={sofa[2]} height={sofa[3]} rx={0.12} />
      </>
    );
  }
  const cy = h / 2;
  const style = heat != null ? ({ '--heat': `${Math.round(8 + 72 * heat)}%` } as CSSProperties) : undefined;
  const inner = w - 0.5;
  return (
    <g className={`pl-st pl-${status} ${className}`} data-st={stationId} transform={`translate(${rect.x} ${rect.y})`} style={style}>
      <rect className="pl-st-body" width={w} height={h} rx={0.3} />
      {deco}
      <rect className="pl-st-hatch" width={w} height={h} rx={0.3} fill={`url(#${uid}-hatch)`} />
      <path className="pl-st-prog" d={`M0 0H${w}V${h}H0Z`} strokeDasharray={`${(perimeter * frac).toFixed(2)} ${perimeter}`} />
      <text className="pl-st-name" x={w / 2} y={cy - 0.14} style={{ fontSize: fitFont(name, inner, 0.6, 0.66) }}>
        {name}
      </text>
      {time && (
        <text className="pl-st-time" x={w / 2} y={cy + 0.5} style={{ fontSize: fitFont(time, inner, 0.56, 0.62) }}>
          {time}
        </text>
      )}
      {sub && h >= 2.4 && (
        <text className="pl-st-sub" x={w / 2} y={cy + 0.98} style={{ fontSize: fitFont(sub, inner, 0.36, 0.55) }}>
          {sub}
        </text>
      )}
    </g>
  );
}
