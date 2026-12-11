import type { NativeRoutes } from '../../http/native.js';
import { MODULE_LABELS } from '../lib/modules.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { can, type AuthUser } from '../../middleware/auth.js';
import { paySupplierSchema, supplierSchema } from './suppliers.schema.js';
import { createSupplier, getSupplierCard, listSuppliers, paySupplierDebt, updateSupplier } from './suppliers.service.js';

/** Деньги — тем, кто ведёт закупки или смотрит отчёты; кассиру для прихода нужен только список */
const seesMoney = (u: AuthUser | undefined) => can(u, 'bar.manage') || can(u, 'reports.view') || can(u, 'expenses.manage');

/** Оплата долга поставщику — расход: нужен и модуль «Расходы» */
function expensesOn(u: AuthUser) {
  if (!u.modules.includes('expenses')) throw new HttpError(403, `Модуль «${MODULE_LABELS.expenses}» выключен в настройках клуба`, 'MODULE_OFF');
}

const id = (p: unknown) => parseId((p as { id: string }).id);

/** Поставщики и долг поставщику (миграция 030). Родные маршруты Fastify */
export const suppliersRoutes: NativeRoutes = (r) => {
  const bar = { module: 'bar' } as const;
  r.get('/', { ...bar, perms: ['bar.sell', 'bar.manage', 'reports.view', 'expenses.manage'] }, async (req) => listSuppliers(seesMoney(req.user)));
  r.post('/', { ...bar, perms: ['bar.manage'] }, async (req, reply) => {
    reply.code(201);
    return createSupplier(parseBody(supplierSchema, req.body), req.user!.id);
  });
  r.put('/:id(^\\d+$)', { ...bar, perms: ['bar.manage'] }, async (req) => {
    await updateSupplier(id(req.params), parseBody(supplierSchema, req.body));
    return { ok: true };
  });
  r.get('/:id(^\\d+$)', { ...bar, perms: ['bar.manage', 'reports.view', 'expenses.manage'] }, async (req) => getSupplierCard(id(req.params)));
  r.post('/:id(^\\d+$)/payments', { ...bar, perms: ['expenses.manage'], guard: expensesOn }, async (req, reply) => {
    const supplierId = id(req.params);
    const d = parseBody(paySupplierSchema, req.body);
    reply.code(201);
    return paySupplierDebt(supplierId, d, req.user!);
  });
};
