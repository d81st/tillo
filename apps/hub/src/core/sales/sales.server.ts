import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { HttpError } from '../../middleware/errors.js';
import { can, MONEY_PERMS } from '../../middleware/auth.js';
import { isoDates } from '../lib/iso.js';
import { createSchema } from './sales.checkout.schema.js';
import { checkout } from './sales.checkout.service.js';
import { deleteSale, listSales } from './sales.list.service.js';
import { createReturnSchema } from './sales.returns.schema.js';
import { returnableSales, returnInfo, createReturn } from './sales.returns.service.js';

const num = z.number().int().positive();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД');
const bar = fn.meta({ module: 'bar', live: ['sales'] });
const read = bar.route({ method: 'GET' });
// Найти чек и посмотреть возврат — и тем, кто видит отчёты (владелец: только просмотр); оформить возврат — sales.refund
const seeReturns = read.meta({ perms: ['sales.refund', 'reports.view'] });

/** Продажи бара (rpc.sales.*): чек, список, удаление и возврат */
export const salesFns = {
  /** Чек кассы: оплата сразу или в чек отрасли (стол клуба, визит салона) — оплатят вместе с ним */
  create: bar.meta({ perms: ['bar.sell', 'visits.manage', 'visits.own'] }).input(createSchema).handler(({ input, context }) => checkout(input, context.user)),
  /** Список продаж: без права на отчёты — только за сегодня */
  list: read
    .meta({ perms: [...MONEY_PERMS] })
    .input(z.object({ from: day.optional(), to: day.optional(), shiftId: num.optional(), limit: z.number().int().min(1).max(300).default(100) }))
    .handler(async ({ input, context }) =>
      isoDates(await listSales({ all: can(context.user, 'reports.view'), from: input.from ?? null, to: input.to ?? null, shiftId: input.shiftId ?? null, limit: input.limit })),
    ),
  /** Удаление продажи: работник — только свою и в первые 5 минут, с правом session.void — любую в открытой смене */
  remove: bar
    .meta({ perms: ['bar.sell', 'session.void'] })
    .input(z.object({ id: num, reason: z.string().default('') }))
    .handler(({ input, context }) => deleteSale(input.id, context.user, input.reason.slice(0, 200))),
  /** Найти чек для возврата: по номеру (#123) или названию товара — оплаченные чеки кассы за 30 дней */
  returnable: seeReturns
    .input(z.object({ q: z.string().max(200).default('') }))
    .handler(async ({ input }) => isoDates(await returnableSales(input.q.trim().replace(/^#/, '')))),
  /** Чек для возврата: позиции, сколько уже вернули и сколько ещё можно */
  returnInfo: seeReturns.input(z.object({ id: num })).handler(async ({ input }) => isoDates(await returnInfo(input.id))),
  /**
   * Возврат: выбранные позиции (штуки или граммы) — деньги из кассы текущей смены, товар на полку или в брак.
   * Сумма — пропорционально тому, что покупатель заплатил за позицию (со скидкой чека); последние единицы — остаток точно.
   */
  createReturn: bar
    .meta({ perms: ['sales.refund'] })
    .input(createReturnSchema.extend({ id: num }))
    .handler(({ input: { id: saleId, ...d }, context }) => {
      if (new Set(d.items.map((i) => i.saleItemId)).size !== d.items.length) throw new HttpError(400, 'Позиция указана дважды', 'VALIDATION', 'items');
      return createReturn(saleId, d, context.user);
    }),
};
