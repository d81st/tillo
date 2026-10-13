import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { audit } from '../../lib/audit.js';

/**
 * Объявления владельца для сотрудников: «С понедельника PS5 — 20 000/час».
 * Читают все сотрудники клуба; пишет и снимает тот, кто управляет настройками.
 * Текст выводится как обычный текст (React экранирует), разметка не поддерживается.
 */
export const announcementsRouter = Router();
announcementsRouter.use(authRequired);

const MAX_ACTIVE = 20;

const view = (r: Record<string, unknown>) => ({
  id: r.id as number,
  text: r.text as string,
  by: (r.by as string | null) ?? null,
  createdAt: r.created_at,
  expiresAt: r.expires_at ?? null,
});

const ACTIVE = `a.deleted_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > now())`;

announcementsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT a.id, a.text, a.created_at, a.expires_at, COALESCE(NULLIF(u.full_name, ''), u.username) AS by
       FROM announcements a LEFT JOIN users u ON u.id = a.created_by
       WHERE ${ACTIVE}
       ORDER BY a.created_at DESC LIMIT ${MAX_ACTIVE}`,
    );
    res.json({ rows: rows.map(view) });
  }),
);

announcementsRouter.post(
  '/',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      z.object({
        text: z.string().trim().min(1, 'Напишите текст объявления').max(500, 'Объявление — до 500 символов'),
        days: z.number().int().min(1, 'От 1 дня').max(30, 'Не больше 30 дней').nullable().optional(),
      }),
      req.body,
    );
    const n = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM announcements a WHERE ${ACTIVE}`);
    if (n.rows[0].n >= MAX_ACTIVE) {
      throw new HttpError(409, `Уже ${MAX_ACTIVE} объявлений — снимите старые, прежде чем добавлять новые`, 'TOO_MANY', 'text');
    }
    const { rows } = await query(
      `INSERT INTO announcements (text, created_by, expires_at)
       VALUES ($1, $2, CASE WHEN $3::int IS NULL THEN NULL ELSE now() + make_interval(days => $3::int) END)
       RETURNING id, text, created_at, expires_at`,
      [b.text, req.user!.id, b.days ?? null],
    );
    await audit(pool, req.user!.id, 'announcement.create', 'announcement', rows[0].id as number, null, { text: b.text, days: b.days ?? null });
    res.status(201).json(view({ ...rows[0], by: req.user!.fullName || req.user!.username }));
  }),
);

announcementsRouter.delete(
  '/:id(\\d+)',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { rows } = await query(
      `UPDATE announcements SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id, text`,
      [id, req.user!.id],
    );
    if (!rows[0]) throw new HttpError(404, 'Объявление не найдено');
    await audit(pool, req.user!.id, 'announcement.delete', 'announcement', id, { text: rows[0].text }, null);
    res.json({ ok: true });
  }),
);
