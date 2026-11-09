import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { todayInBusinessTz } from '../../core/clock.js';
import { entrySchema, monthSchema, staffPaySchema } from './payroll.schema.js';
import { addEntry, payroll, setStaffPay, voidEntry } from './payroll.service.js';

/** Зарплата сотрудников: расчёт за месяц, ставки, премии и штрафы, авансы и выплаты */
export const payrollRouter = Router();
payrollRouter.use(authRequired);

const monthOf = (v: unknown): string => {
  const m = typeof v === 'string' && v ? v : todayInBusinessTz().slice(0, 7);
  if (!monthSchema.safeParse(m).success) throw new HttpError(400, 'Месяц в формате ГГГГ-ММ', 'VALIDATION', 'month');
  return m;
};

payrollRouter.get(
  '/',
  requirePerm('payroll.manage'),
  asyncHandler(async (req, res) => {
    res.json(await payroll(monthOf(req.query.month)));
  }),
);

/** Своя зарплата — каждому сотруднику, без чужих цифр */
payrollRouter.get(
  '/me',
  asyncHandler(async (req, res) => {
    const view = await payroll(monthOf(req.query.month), req.user!.id);
    res.json({ month: view.month, row: view.rows[0] ?? null });
  }),
);

payrollRouter.put(
  '/staff/:userId(\\d+)',
  requirePerm('payroll.manage'),
  asyncHandler(async (req, res) => {
    res.json(await setStaffPay(parseId(req.params.userId), parseBody(staffPaySchema, req.body), req.user!.id));
  }),
);

payrollRouter.post(
  '/entries',
  requirePerm('payroll.manage'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await addEntry(parseBody(entrySchema, req.body), req.user!));
  }),
);

payrollRouter.post(
  '/entries/:id(\\d+)/void',
  requirePerm('payroll.manage'),
  asyncHandler(async (req, res) => {
    res.json(await voidEntry(parseId(req.params.id), req.user!.id));
  }),
);
