import { z } from 'zod';
import { pool } from '../../db/pool.js';

export const localId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'Неверный id элемента плана');

/** Метры на плане: шаг 0,1, чтобы в базу не попадали «0.30000000000000004» */
export const meters = (min: number, max: number) =>
  z
    .number()
    .finite()
    .min(min)
    .max(max)
    .transform((v) => Math.round(v * 10) / 10);

export const MAX_ITEMS = 80;

export const MAX_ROOMS = 60;

export const MAX_FLOORS = 10;

export const ROOM_TYPES = ['ps', 'pool', 'vip', 'service', 'hall'] as const;

export const ITEM_KINDS = ['door', 'desk', 'counter', 'stairs'] as const;

export const roomSchema = z.object({
  id: localId,
  name: z.string().trim().max(30, 'Название комнаты — до 30 символов'),
  type: z.enum(ROOM_TYPES),
  x: meters(0, 80),
  y: meters(0, 80),
  w: meters(0.5, 80),
  h: meters(0.5, 80),
});

export const itemSchema = z.object({
  id: localId,
  kind: z.enum(ITEM_KINDS),
  label: z.string().trim().max(24, 'Подпись — до 24 символов').default(''),
  x: meters(0, 80),
  y: meters(0, 80),
  w: meters(0.2, 80),
  h: meters(0.2, 80),
});

export const floorSchema = z.object({
  /** id существующего этажа строкой или временный ключ нового («new-…») */
  key: z.string().regex(/^(\d{1,9}|new-[A-Za-z0-9_-]{1,40})$/, 'Неверный этаж'),
  name: z.string().trim().min(1, 'Укажите название этажа').max(24, 'Название этажа — до 24 символов'),
  hint: z.string().trim().max(30, 'Подпись этажа — до 30 символов').default(''),
  w: meters(4, 80),
  h: meters(4, 80),
  rooms: z.array(roomSchema).max(MAX_ROOMS, `На этаже — не больше ${MAX_ROOMS} комнат`),
  items: z.array(itemSchema).max(MAX_ITEMS, `На этаже — не больше ${MAX_ITEMS} предметов`),
});

export const placementSchema = z.object({
  stationId: z.number().int().positive(),
  floorKey: z.string(),
  x: meters(0, 80),
  y: meters(0, 80),
  w: meters(1, 12),
  h: meters(1, 12),
  rot: z.number().int().min(0).max(3),
});

export const planSchema = z.object({
  floors: z.array(floorSchema).max(MAX_FLOORS, `Не больше ${MAX_FLOORS} этажей`),
  placements: z.array(placementSchema).max(500),
});

export type PlanInput = z.infer<typeof planSchema>;
