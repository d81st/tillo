import { fn, todayInBusinessTz } from '@hub/kit';
import { entryIdSchema, entrySchema, monthInputSchema, setRatesSchema } from './payroll.schema.js';
import { addEntry, payroll, setStaffPay, voidEntry } from './payroll.service.js';

/**
 * Серверные функции «Зарплаты» (учебник, глава 8): расчёт за месяц, своя зарплата, ставки, премии и штрафы,
 * авансы и выплаты. Своего ключа модуля у «Зарплаты» нет — это часть ядра с правом payroll.manage.
 * Тема живых данных — payroll; аванс и выплата — ещё и расход (expenses отмечает сервис: changed).
 */
const pay = fn.meta({ live: ['payroll'] });
const manage = pay.meta({ perms: ['payroll.manage'] });
const monthOf = (month: string | undefined) => month ?? todayInBusinessTz().slice(0, 7);

export const payrollFns = {
  /** Расчёт всех сотрудников за месяц */
  list: manage
    .route({ method: 'GET' })
    .input(monthInputSchema)
    .handler(({ input }) => payroll(monthOf(input.month))),

  /** Своя зарплата — каждому сотруднику, без чужих цифр */
  mine: pay
    .route({ method: 'GET' })
    .input(monthInputSchema)
    .handler(async ({ input, context }) => {
      const view = await payroll(monthOf(input.month), context.user.id);
      return { month: view.month, row: view.rows[0] ?? null };
    }),

  /** Ставки сотрудника: оклад в месяц и за открытую им смену */
  setRates: manage.input(setRatesSchema).handler(({ input: { userId, ...rates }, context }) => setStaffPay(userId, rates, context.user.id)),

  /** Премия, штраф, аванс или выплата за месяц; возвращает новый расчёт сотрудника */
  addEntry: manage.input(entrySchema).handler(({ input, context }) => addEntry(input, context.user)),

  /** Отменить запись (деньги возвращаются в кассу, если смена ещё не сдана) */
  voidEntry: manage.input(entryIdSchema).handler(({ input, context }) => voidEntry(input.id, context.user.id)),
};
