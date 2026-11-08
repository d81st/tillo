import { Router } from 'express';
import { requireModule } from '../../core/modules.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { createExpenseSchema, type ExpenseFilter } from './expenses.schema.js';
import { createExpense, deleteExpense, listExpenses } from './expenses.service.js';

export const expensesRouter = Router();
expensesRouter.use(authRequired, requireModule('expenses'));

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

expensesRouter.get(
  '/',
  requirePerm('expenses.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const q = req.query;
    const filter: ExpenseFilter = {
      shiftId: q.shiftId ? Number(q.shiftId) : undefined,
      from: str(q.from),
      to: str(q.to),
      category: str(q.category),
      method: str(q.method),
    };
    res.json(await listExpenses(filter));
  }),
);

expensesRouter.post(
  '/',
  requirePerm('expenses.manage'),
  asyncHandler(async (req, res) => {
    const input = parseBody(createExpenseSchema, req.body);
    res.status(201).json(await createExpense(input, req.user!.id));
  }),
);

expensesRouter.delete(
  '/:id(\\d+)',
  requirePerm('expenses.manage'),
  asyncHandler(async (req, res) => {
    await deleteExpense(parseId(req.params.id), req.user!.id);
    res.json({ ok: true });
  }),
);
