import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { can, type AuthUser } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errors.js';
import { pool } from '../../db/pool.js';
import { numberingConfigSchema } from './numbering.schema.js';
import { getSeries } from './numbering.series.js';
import { nextNumber, numberInfo, numberingList, saveNumberingConfig } from './numbering.service.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата — ГГГГ-ММ-ДД');
const series = z.string().min(1).max(40);

/** Ряд, который сотруднику виден: его модуль включён и есть право вести такие документы; иначе — «нет такого ряда» */
function visibleSeries(user: AuthUser, key: string) {
  const s = getSeries(key);
  if (!user.modules.includes(s.module) || !s.perms.some((p) => can(user, p))) throw new HttpError(404, 'Такого ряда номеров нет');
  return s;
}

const manage = fn.meta({ perms: ['settings.manage'] });

/**
 * Нумерация документов (rpc.numbering.*): следующий номер ряда спрашивает тот, кто ведёт документы; шаблон меняет
 * владелец и администратор.
 */
export const numberingFns = {
  list: manage.route({ method: 'GET' }).handler(({ context }) => numberingList(context.user)),
  next: fn
    .route({ method: 'GET' })
    .input(z.object({ series, date: day.optional() }))
    .handler(({ input, context }) => nextNumber(pool, visibleSeries(context.user, input.series).key, input.date)),
  info: fn
    .route({ method: 'GET' })
    .input(z.object({ series, date: day.optional(), exclude: z.number().int().positive().optional() }))
    .handler(({ input, context }) => numberInfo(pool, visibleSeries(context.user, input.series).key, input.date, input.exclude)),
  save: manage
    .meta({ live: ['numbering'] })
    .input(numberingConfigSchema.extend({ series }))
    .handler(({ input: { series: key, ...cfg }, context }) => saveNumberingConfig(key, cfg, context.user)),
};
