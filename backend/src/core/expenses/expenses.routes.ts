import type { NativeRoutes } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { createExpenseSchema, type ExpenseFilter } from './expenses.schema.js';
import { createExpense, deleteExpense, listExpenses } from './expenses.service.js';

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

/** Расходы. Родные маршруты Fastify */
export const expensesRoutes: NativeRoutes = (r) => {
  const m = { module: 'expenses' } as const;
  r.get('/', { ...m, perms: ['expenses.manage', 'reports.view'] }, async (req) => {
    const q = req.query as Record<string, unknown>;
    const filter: ExpenseFilter = {
      shiftId: q.shiftId ? Number(q.shiftId) : undefined,
      from: str(q.from),
      to: str(q.to),
      category: str(q.category),
      method: str(q.method),
    };
    return listExpenses(filter);
  });
  r.post('/', { ...m, perms: ['expenses.manage'] }, async (req, reply) => {
    const input = parseBody(createExpenseSchema, req.body);
    reply.code(201);
    return createExpense(input, req.user!.id);
  });
  r.delete('/:id(^\\d+$)', { ...m, perms: ['expenses.manage'] }, async (req) => {
    await deleteExpense(parseId((req.params as { id: string }).id), req.user!.id);
    return { ok: true };
  });
};
