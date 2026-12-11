import type { NativeRoutes } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { todayInBusinessTz } from '../lib/clock.js';
import { entrySchema, monthSchema, staffPaySchema } from './payroll.schema.js';
import { addEntry, payroll, setStaffPay, voidEntry } from './payroll.service.js';

const monthOf = (q: unknown): string => {
  const v = (q as Record<string, unknown>).month;
  const m = typeof v === 'string' && v ? v : todayInBusinessTz().slice(0, 7);
  if (!monthSchema.safeParse(m).success) throw new HttpError(400, 'Месяц в формате ГГГГ-ММ', 'VALIDATION', 'month');
  return m;
};

/** Зарплата сотрудников: расчёт за месяц, ставки, премии и штрафы, авансы и выплаты. Родные маршруты Fastify */
export const payrollRoutes: NativeRoutes = (r) => {
  const manage = { perms: ['payroll.manage' as const] };
  r.get('/', manage, async (req) => payroll(monthOf(req.query)));
  /** Своя зарплата — каждому сотруднику, без чужих цифр */
  r.get('/me', {}, async (req) => {
    const view = await payroll(monthOf(req.query), req.user!.id);
    return { month: view.month, row: view.rows[0] ?? null };
  });
  r.put('/staff/:userId(^\\d+$)', manage, async (req) => setStaffPay(parseId((req.params as { userId: string }).userId), parseBody(staffPaySchema, req.body), req.user!.id));
  r.post('/entries', manage, async (req, reply) => {
    reply.code(201);
    return addEntry(parseBody(entrySchema, req.body), req.user!);
  });
  r.post('/entries/:id(^\\d+$)/void', manage, async (req) => voidEntry(parseId((req.params as { id: string }).id), req.user!.id));
};
