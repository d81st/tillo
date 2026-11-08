import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { audit } from '../../core/audit.js';
import { MAX_ACTIVE, type CreateAnnouncementInput } from './announcements.schema.js';
import type { AnnouncementView } from './announcements.types.js';

const ACTIVE = `a.deleted_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > now())`;

const view = (r: Record<string, unknown>): AnnouncementView => ({
  id: r.id as number,
  text: r.text as string,
  by: (r.by as string | null) ?? null,
  createdAt: r.created_at,
  expiresAt: r.expires_at ?? null,
});

/** Действующие объявления, новые сверху */
export async function listAnnouncements(): Promise<AnnouncementView[]> {
  const { rows } = await query(
    `SELECT a.id, a.text, a.created_at, a.expires_at, COALESCE(NULLIF(u.full_name, ''), u.username) AS by
     FROM announcements a LEFT JOIN users u ON u.id = a.created_by
     WHERE ${ACTIVE}
     ORDER BY a.created_at DESC LIMIT ${MAX_ACTIVE}`,
  );
  return rows.map(view);
}

export async function createAnnouncement(input: CreateAnnouncementInput, user: { id: number; name: string }): Promise<AnnouncementView> {
  const n = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM announcements a WHERE ${ACTIVE}`);
  if (n.rows[0].n >= MAX_ACTIVE) {
    throw new HttpError(409, `Уже ${MAX_ACTIVE} объявлений — снимите старые, прежде чем добавлять новые`, 'TOO_MANY', 'text');
  }
  const { rows } = await query(
    `INSERT INTO announcements (text, created_by, expires_at)
     VALUES ($1, $2, CASE WHEN $3::int IS NULL THEN NULL ELSE now() + make_interval(days => $3::int) END)
     RETURNING id, text, created_at, expires_at`,
    [input.text, user.id, input.days ?? null],
  );
  await audit(pool, user.id, 'announcement.create', 'announcement', rows[0].id as number, null, { text: input.text, days: input.days ?? null });
  return view({ ...rows[0], by: user.name });
}

/** Снятие — отметка в строке: история объявлений остаётся */
export async function removeAnnouncement(id: number, userId: number): Promise<void> {
  const { rows } = await query(
    `UPDATE announcements SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id, text`,
    [id, userId],
  );
  if (!rows[0]) throw new HttpError(404, 'Объявление не найдено');
  await audit(pool, userId, 'announcement.delete', 'announcement', id, { text: rows[0].text }, null);
}
