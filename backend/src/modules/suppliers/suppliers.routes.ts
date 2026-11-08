import { Router } from 'express';
import { requireModule } from '../../core/modules.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, can, requirePerm, type AuthUser } from '../../middleware/auth.js';
import { paySupplierSchema, supplierSchema } from './suppliers.schema.js';
import { createSupplier, getSupplierCard, listSuppliers, paySupplierDebt, updateSupplier } from './suppliers.service.js';

/** Поставщики и долг поставщику (миграция 030) */
export const suppliersRouter = Router();
suppliersRouter.use(authRequired, requireModule('bar'));

/** Деньги — тем, кто ведёт закупки или смотрит отчёты; кассиру для прихода нужен только список */
const seesMoney = (u: AuthUser | undefined) => can(u, 'bar.manage') || can(u, 'reports.view') || can(u, 'expenses.manage');

suppliersRouter.get(
  '/',
  requirePerm('bar.sell', 'bar.manage', 'reports.view', 'expenses.manage'),
  asyncHandler(async (req, res) => {
    res.json(await listSuppliers(seesMoney(req.user)));
  }),
);

suppliersRouter.post(
  '/',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await createSupplier(parseBody(supplierSchema, req.body), req.user!.id));
  }),
);

suppliersRouter.put(
  '/:id(\\d+)',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    await updateSupplier(parseId(req.params.id), parseBody(supplierSchema, req.body));
    res.json({ ok: true });
  }),
);

suppliersRouter.get(
  '/:id(\\d+)',
  requirePerm('bar.manage', 'reports.view', 'expenses.manage'),
  asyncHandler(async (req, res) => {
    res.json(await getSupplierCard(parseId(req.params.id)));
  }),
);

suppliersRouter.post(
  '/:id(\\d+)/payments',
  requirePerm('expenses.manage'),
  requireModule('expenses'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(paySupplierSchema, req.body);
    res.status(201).json(await paySupplierDebt(id, d, req.user!));
  }),
);
