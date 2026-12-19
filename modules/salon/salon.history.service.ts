import type { z } from 'zod';
import { type AuthUser, can, HttpError, pool } from '@hub/kit';
import type { colorNoteSchema } from './salon.history.schema.js';
import type { ClientHistory } from './salon.types.js';

/** Время для экрана — строкой ISO (через функцию дата пришла бы датой, а экран считает от строки) */
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : null);

const PHOTO_CAP = 30;

async function assertCustomer(customerId: number) {
  const { rows } = await pool.query('SELECT id FROM customers WHERE id = $1', [customerId]);
  if (!rows[0]) throw new HttpError(404, 'Клиент не найден');
}

async function assertVisit(customerId: number, visitId: number | null) {
  if (!visitId) return;
  const { rows } = await pool.query('SELECT id FROM visits WHERE id = $1 AND customer_id = $2', [visitId, customerId]);
  if (!rows[0]) throw new HttpError(400, 'Этот визит не этого клиента', 'VALIDATION', 'visitId');
}

export async function clientHistory(customerId: number, user: AuthUser): Promise<ClientHistory> {
  await assertCustomer(customerId);
  const manage = can(user, 'visits.manage');
  const [colors, photos] = await Promise.all([
    pool.query(
      `SELECT n.id, n.formula, n.visit_id, n.created_at, COALESCE(NULLIF(u.full_name, ''), u.username, '') AS author
       FROM customer_color_notes n LEFT JOIN users u ON u.id = n.created_by
       WHERE n.customer_id = $1 ORDER BY n.created_at DESC LIMIT 50`,
      [customerId],
    ),
    pool.query(
      `SELECT id, visit_id, created_at, created_by FROM customer_photos
       WHERE customer_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT $2`,
      [customerId, PHOTO_CAP],
    ),
  ]);
  return {
    colors: colors.rows.map((r: Record<string, unknown>) => ({
      id: r.id as number,
      formula: r.formula as string,
      visitId: (r.visit_id as number | null) ?? null,
      createdAt: iso(r.created_at)!,
      author: (r.author as string) ?? '',
    })),
    photos: photos.rows.map((r: Record<string, unknown>) => ({
      id: r.id as number,
      visitId: (r.visit_id as number | null) ?? null,
      createdAt: iso(r.created_at)!,
      canHide: manage || Number(r.created_by) === user.id,
    })),
  };
}

export async function addColorNote(customerId: number, d: z.infer<typeof colorNoteSchema>, user: AuthUser) {
  await assertCustomer(customerId);
  await assertVisit(customerId, d.visitId ?? null);
  const { rows } = await pool.query(
    `INSERT INTO customer_color_notes (customer_id, visit_id, formula, created_by)
     VALUES ($1, $2, $3, $4) RETURNING id, formula, visit_id, created_at`,
    [customerId, d.visitId ?? null, d.formula, user.id],
  );
  const r = rows[0];
  return { id: r.id as number, formula: r.formula as string, visitId: (r.visit_id as number | null) ?? null, createdAt: iso(r.created_at)!, author: user.fullName || user.username };
}

export async function addPhoto(customerId: number, bytes: Buffer, visitId: number | null, user: AuthUser) {
  await assertCustomer(customerId);
  await assertVisit(customerId, visitId);
  if (bytes.length < 100 || bytes.length > 500_000 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new HttpError(400, 'Нужно фото JPEG не тяжелее 500 КБ', 'VALIDATION');
  }
  const count = await pool.query('SELECT count(*)::int AS n FROM customer_photos WHERE customer_id = $1 AND deleted_at IS NULL', [customerId]);
  if ((count.rows[0].n as number) >= PHOTO_CAP) throw new HttpError(400, 'У клиента уже 30 фото — уберите старое', 'PHOTO_CAP');
  const { rows } = await pool.query(
    `INSERT INTO customer_photos (customer_id, visit_id, bytes, created_by) VALUES ($1, $2, $3, $4) RETURNING id, visit_id, created_at`,
    [customerId, visitId, bytes, user.id],
  );
  const r = rows[0];
  return { id: r.id as number, visitId: (r.visit_id as number | null) ?? null, createdAt: iso(r.created_at)!, canHide: true };
}

export async function photoBytes(id: number) {
  const { rows } = await pool.query('SELECT bytes FROM customer_photos WHERE id = $1 AND deleted_at IS NULL', [id]);
  const bytes = rows[0]?.bytes as Buffer | undefined;
  if (!bytes) throw new HttpError(404, 'Фото не найдено');
  return bytes;
}

export async function hidePhoto(id: number, user: AuthUser) {
  const { rows } = await pool.query(
    'SELECT created_by FROM customer_photos WHERE id = $1 AND deleted_at IS NULL',
    [id],
  );
  const row = rows[0] as { created_by: number | null } | undefined;
  if (!row) throw new HttpError(404, 'Фото не найдено');
  if (!can(user, 'visits.manage') && Number(row.created_by) !== user.id) throw new HttpError(403, 'Чужое фото убирает администратор', 'FORBIDDEN');
  await pool.query('UPDATE customer_photos SET deleted_at = now() WHERE id = $1', [id]);
  return { ok: true };
}
