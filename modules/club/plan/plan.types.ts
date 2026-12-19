/** План зала — одно описание на сервер и экран (учебник, глава 14): без библиотек */
export type RoomType = 'ps' | 'pool' | 'vip' | 'service' | 'hall';
export type PlanItemKind = 'door' | 'desk' | 'counter' | 'stairs';
export interface PlanRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PlanRoom extends PlanRect {
  id: string;
  name: string;
  type: RoomType;
}
export interface PlanItem extends PlanRect {
  id: string;
  kind: PlanItemKind;
  label: string;
}
export interface PlanFloor {
  id: number;
  name: string;
  hint: string;
  w: number;
  h: number;
  rooms: PlanRoom[];
  items: PlanItem[];
}
export interface PlanPlacement extends PlanRect {
  stationId: number;
  floorId: number;
  /** Куда смотрит экран приставки: 0 — вверх, 1 — вправо, 2 — вниз, 3 — влево */
  rot: number;
}
export interface FloorPlan {
  floors: PlanFloor[];
  placements: PlanPlacement[];
}
