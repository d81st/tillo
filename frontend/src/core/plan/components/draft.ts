import type { FloorPlan, PlanItem, PlanRect, PlanRoom } from '../plan.types';
import type { Station } from '../../../industries/club/stations';

/** Этаж в черновике: у новых этажей ключ «new-…», у сохранённых — id строкой */
export interface DraftFloor {
  key: string;
  name: string;
  hint: string;
  w: number;
  h: number;
  rooms: PlanRoom[];
  items: PlanItem[];
}
export interface DraftPlace extends PlanRect {
  floorKey: string;
  rot: number;
}
export interface Draft {
  floors: DraftFloor[];
  places: Record<number, DraftPlace>;
}
export type Sel = { type: 'room' | 'item'; id: string } | { type: 'st'; id: number } | null;

export const STEP = 0.5;
export const snap = (v: number) => Math.round(v / STEP) * STEP;
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
let seq = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
export const fmtM = (v: number) => String(v).replace('.', ',');

export function fromPlan(p: FloorPlan): Draft {
  return {
    floors: p.floors.map((f) => ({ key: String(f.id), name: f.name, hint: f.hint, w: f.w, h: f.h, rooms: f.rooms, items: f.items })),
    places: Object.fromEntries(p.placements.map((x) => [x.stationId, { floorKey: String(x.floorId), x: x.x, y: x.y, w: x.w, h: x.h, rot: x.rot }])),
  };
}

export const stationSize = (st: Station) => (st.icon === 'billiard' ? { w: 5, h: 2.8 } : { w: 4, h: 3 });

/** Самый дальний край содержимого этажа — меньше него этаж не уменьшить */
export function extents(d: Draft, f: DraftFloor) {
  const rects: PlanRect[] = [...f.rooms, ...f.items, ...Object.values(d.places).filter((p) => p.floorKey === f.key)];
  return { w: Math.max(4, ...rects.map((r) => r.x + r.w)), h: Math.max(4, ...rects.map((r) => r.y + r.h)) };
}
