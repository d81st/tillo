import { z } from 'zod';
import { REPORT_ACTIONS, reportsQuerySchema } from '../reports/index.js';

export const templateUploadSchema = z.object({
  template: z
    .string()
    .min(1, 'Template data required')
    .regex(/^[A-Za-z0-9+/]+=*$/, 'Template must be base64'),
});

/**
 * Body schema for `PATCH /api/admin/creators/:id/role` — restricts the target
 * role to the values supported by `creators.role`. The corresponding audit
 * event is written from the service layer.
 */
export const creatorRoleUpdateSchema = z.object({
  role: z.enum(['creator', 'admin']),
});

/**
 * Body schema for `PATCH /api/admin/reports/:id/owner` — the new owner must
 * be a valid creator UUID. The corresponding audit event
 * is written from the service layer.
 */
export const reportOwnerUpdateSchema = z.object({
  creatorId: z.uuid(),
});

/** Логин: латиница в нижнем регистре, цифры, точка, дефис, подчёркивание. */
export const LOGIN_PATTERN = /^[a-z0-9._-]{3,32}$/;

/** Body schema for `POST /api/admin/creators` — новый сотрудник. */
export const creatorCreateSchema = z.object({
  login: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      LOGIN_PATTERN,
      'Логин: от 3 до 32 латинских букв, цифр, точек, дефисов или подчёркиваний',
    ),
  full_name: z.string().trim().min(2).max(255),
  role: z.enum(['creator', 'admin']).default('creator'),
});

const isoDay = z.iso.date();

/**
 * Query of `GET /api/admin/reports`: поиск и статус, как у работника, плюс
 * работник, отрезок дат заключения и состояние выдачи.
 */
export const adminReportsQuerySchema = reportsQuerySchema
  .extend({
    creator_id: z.uuid().optional(),
    date_from: isoDay.optional(),
    date_to: isoDay.optional(),
    /** `issued` — документ скачивали; `edited` — менялось после скачивания. */
    issue: z.enum(['issued', 'edited']).optional(),
  })
  .refine((q) => !q.date_from || !q.date_to || q.date_from <= q.date_to, {
    message: 'Дата «с» позже даты «по»',
    path: ['date_to'],
  });

export type AdminReportsQuery = z.infer<typeof adminReportsQuerySchema>;

/** Query of `GET /api/admin/events`: журнал действий офиса. */
export const adminEventsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(30),
  creator_id: z.uuid().optional(),
  action: z.enum(REPORT_ACTIONS).optional(),
});

export type AdminEventsQuery = z.infer<typeof adminEventsQuerySchema>;
