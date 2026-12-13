import type { PlanItemKind, RoomType } from '../plan.types';

/** Детали плана без разметки — общие для фигур на React (редактор) и Solid (живая карта) */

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

export type MapStatus = 'free' | 'soon' | 'busy' | 'ending' | 'up' | 'paused';

/** Рамка плана; класс pl-box в светлой теме включает тёмные токены (plan.css) */
export const planBox = 'pl-box relative overflow-auto rounded-lg border border-border bg-background';
