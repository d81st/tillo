import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { MODULE_LABELS } from '../lib/modules.js';
import { HttpError } from '../../middleware/errors.js';
import { can, type AuthUser } from '../../middleware/auth.js';
import { isoDates } from '../lib/iso.js';
import { paySupplierSchema, supplierSchema } from './suppliers.schema.js';
import { createSupplier, getSupplierCard, listSuppliers, paySupplierDebt, updateSupplier } from './suppliers.service.js';

/** Деньги — тем, кто ведёт закупки или смотрит отчёты; кассиру для прихода нужен только список */
const seesMoney = (u: AuthUser | undefined) => can(u, 'bar.manage') || can(u, 'reports.view') || can(u, 'expenses.manage');
const id = z.number().int().positive();
const bar = fn.meta({ module: 'bar', live: ['suppliers'] });

/** Поставщики и долг поставщику (rpc.suppliers.*) */
export const suppliersFns = {
  /** Поставщики и долг перед ними */
  list: bar
    .meta({ perms: ['bar.sell', 'bar.manage', 'reports.view', 'expenses.manage'] })
    .route({ method: 'GET' })
    .handler(async ({ context }) => isoDates(await listSuppliers(seesMoney(context.user)))),
  /** Поставщик: приходы и оплаты */
  card: bar
    .meta({ perms: ['bar.manage', 'reports.view', 'expenses.manage'] })
    .route({ method: 'GET' })
    .input(z.object({ id }))
    .handler(async ({ input }) => isoDates(await getSupplierCard(input.id))),
  /** Новый или правка: есть id — правка */
  save: bar
    .meta({ perms: ['bar.manage'] })
    .input(supplierSchema.extend({ id: id.optional() }))
    .handler(async ({ input: { id: supplierId, ...d }, context }) => {
      if (!supplierId) return createSupplier(d, context.user.id);
      await updateSupplier(supplierId, d);
      return { id: supplierId };
    }),
  /** Оплата долга поставщику — расход: нужен и модуль «Расходы» */
  pay: bar
    .meta({
      perms: ['expenses.manage'],
      live: ['suppliers', 'expenses'],
      guard: (u) => {
        if (!u.modules.includes('expenses')) throw new HttpError(403, `Модуль «${MODULE_LABELS.expenses}» выключен в настройках клуба`, 'MODULE_OFF');
      },
    })
    .input(paySupplierSchema.extend({ id }))
    .handler(({ input: { id: supplierId, ...d }, context }) => paySupplierDebt(supplierId, d, context.user)),
};
