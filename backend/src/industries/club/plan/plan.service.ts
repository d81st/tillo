import { pool } from '../../../db/pool.js';
import { HttpError } from '../../../middleware/errors.js';
import { audit } from '../../../core/lib/audit.js';
import { num, withTx, type Db } from '../../../core/lib/db.js';
import type { PlanInput } from './plan.schema.js';

type FloorRow = { id: number; name: string; hint: string; width: string; height: string; layout: { rooms?: unknown[]; items?: unknown[] } };

export async function loadPlan(db: Db) {
  const f = await db.query<FloorRow>('SELECT id, name, hint, width, height, layout FROM floors ORDER BY sort_order, id');
  const p = await db.query<{ id: number; floor_id: number; plan_x: string; plan_y: string; plan_w: string; plan_h: string; plan_rot: number }>(
    'SELECT id, floor_id, plan_x, plan_y, plan_w, plan_h, plan_rot FROM stations WHERE floor_id IS NOT NULL ORDER BY id',
  );
  return {
    floors: f.rows.map((r) => ({
      id: r.id,
      name: r.name,
      hint: r.hint,
      w: num(r.width),
      h: num(r.height),
      rooms: r.layout?.rooms ?? [],
      items: r.layout?.items ?? [],
    })),
    placements: p.rows.map((r) => ({
      stationId: r.id,
      floorId: r.floor_id,
      x: num(r.plan_x),
      y: num(r.plan_y),
      w: num(r.plan_w),
      h: num(r.plan_h),
      rot: r.plan_rot,
    })),
  };
}

/** Всё на плане должно лежать внутри своего этажа — иначе на экране оно «вылезет» за стены */
function assertInside(what: string, o: { x: number; y: number; w: number; h: number }, f: { name: string; w: number; h: number }, field: string) {
  if (o.x + o.w > f.w + 0.001 || o.y + o.h > f.h + 0.001) {
    throw new HttpError(400, `${what} выходит за границы этажа «${f.name}» (${f.w}×${f.h} м)`, 'VALIDATION', field);
  }
}

export async function getPlan() {
  return (await loadPlan(pool));
}

/** Сохранить план целиком: этажи, комнаты, предметы и расстановку точек */
export async function savePlan(b: PlanInput, userId: number) {
  const keys = new Set<string>();
  for (const f of b.floors) {
    if (keys.has(f.key)) throw new HttpError(400, 'Этаж повторяется', 'VALIDATION', 'floors');
    keys.add(f.key);
    const ids = new Set<string>();
    for (const r of f.rooms) {
      assertInside(`Комната «${r.name || 'без названия'}»`, r, f, 'rooms');
      if (ids.has(r.id)) throw new HttpError(400, 'Повторяется элемент плана', 'VALIDATION', 'rooms');
      ids.add(r.id);
    }
    for (const it of f.items) {
      assertInside('Предмет', it, f, 'items');
      if (ids.has(it.id)) throw new HttpError(400, 'Повторяется элемент плана', 'VALIDATION', 'items');
      ids.add(it.id);
    }
  }
  const placedIds = new Set<number>();
  for (const p of b.placements) {
    const f = b.floors.find((x) => x.key === p.floorKey);
    if (!f) throw new HttpError(400, 'Точка стоит на этаже, которого нет', 'VALIDATION', 'placements');
    if (placedIds.has(p.stationId)) throw new HttpError(400, 'Точка стоит на плане дважды', 'VALIDATION', 'placements');
    placedIds.add(p.stationId);
    assertInside('Точка', p, f, 'placements');
  }

  const saved = await withTx(async (client) => {
    // Только точки своего клуба (RLS): чужой id просто не найдётся
    if (placedIds.size) {
      const own = await client.query<{ id: number }>('SELECT id FROM stations WHERE id = ANY($1::int[])', [[...placedIds]]);
      if (own.rowCount !== placedIds.size) throw new HttpError(400, 'Точка не найдена', 'VALIDATION', 'placements');
    }
    const existing = await client.query<{ id: number }>('SELECT id FROM floors FOR UPDATE');
    const existingIds = new Set(existing.rows.map((r) => r.id));
    const idByKey = new Map<string, number>();
    for (const [i, f] of b.floors.entries()) {
      const layout = JSON.stringify({ rooms: f.rooms, items: f.items });
      const asId = /^\d+$/.test(f.key) ? Number(f.key) : null;
      if (asId !== null && existingIds.has(asId)) {
        await client.query(
          `UPDATE floors SET name = $1, hint = $2, width = $3, height = $4, sort_order = $5, layout = $6::jsonb, updated_at = now() WHERE id = $7`,
          [f.name, f.hint, f.w, f.h, i, layout, asId],
        );
        idByKey.set(f.key, asId);
      } else {
        const r = await client.query<{ id: number }>(
          `INSERT INTO floors (name, hint, width, height, sort_order, layout) VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING id`,
          [f.name, f.hint, f.w, f.h, i, layout],
        );
        idByKey.set(f.key, r.rows[0].id);
      }
    }
    const keep = [...idByKey.values()];
    const removed = [...existingIds].filter((id) => !keep.includes(id));
    if (removed.length) await client.query('DELETE FROM floors WHERE id = ANY($1::int[])', [removed]);

    await client.query(
      'UPDATE stations SET floor_id = NULL, plan_x = NULL, plan_y = NULL, plan_w = NULL, plan_h = NULL, plan_rot = 0 WHERE floor_id IS NOT NULL',
    );
    for (const p of b.placements) {
      await client.query('UPDATE stations SET floor_id = $1, plan_x = $2, plan_y = $3, plan_w = $4, plan_h = $5, plan_rot = $6 WHERE id = $7', [
        idByKey.get(p.floorKey),
        p.x,
        p.y,
        p.w,
        p.h,
        p.rot,
        p.stationId,
      ]);
    }
    await audit(client, userId, 'plan.update', 'plan', null, null, {
      floors: b.floors.length,
      rooms: b.floors.reduce((n, f) => n + f.rooms.length, 0),
      stations: b.placements.length,
      removedFloors: removed.length,
    });
    return loadPlan(client);
  });
  return (saved);
}
