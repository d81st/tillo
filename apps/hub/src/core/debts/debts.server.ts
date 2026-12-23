import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { HttpError } from '../../middleware/errors.js';
import { isManager } from '../../middleware/auth.js';
import { todayInBusinessTz } from '../lib/clock.js';
import { isoDates } from '../lib/iso.js';
import { approvePaymentsSchema, disputePaymentSchema } from './debts.approvals.schema.js';
import { listApprovals, approvePayments, disputePayment } from './debts.approvals.service.js';
import { markRemindedSchema } from './debts.calls.schema.js';
import { callList, markReminded } from './debts.calls.service.js';
import { listDebtors } from './debts.debtors.service.js';
import { customerLedger } from './debts.ledger.service.js';
import { payDebtSchema, writeOffDebtSchema } from './debts.payments.schema.js';
import { payDebt, voidPayment, writeOffDebt } from './debts.payments.service.js';
import { correctDebtSchema, createDebtSchema } from './debts.posting.schema.js';
import { correctDebt, createDebt } from './debts.posting.service.js';

const id = z.number().int().positive();
const debts = fn.meta({ module: 'debts', live: ['debts'] });
const sees = debts.meta({ perms: ['debts.manage', 'reports.view'] }).route({ method: 'GET' });
const manage = debts.meta({ perms: ['debts.manage'] });
const approve = debts.meta({ perms: ['debts.approve'] });

/** Долги (rpc.debts.*): должники, кредитная история, звонки, проводки, оплаты и утверждение погашений */
export const debtsFns = {
  /** Должники по клиентам, с KPI */
  debtors: sees
    .input(
      z.object({
        status: z.enum(['active', 'closed']).default('active'),
        q: z.string().max(10_000).default(''),
        sort: z.string().max(30).default('amount'),
      }),
    )
    .handler(async ({ input }) => isoDates(await listDebtors(input.status, input.q.trim().toLowerCase(), input.sort))),
  /** Кредитная история клиента: журнал движений с остатком после каждого, цифры и подсказка статуса */
  ledger: sees.input(z.object({ id })).handler(async ({ input }) => isoDates(await customerLedger(input.id))),
  /** Кому позвонить: срок возврата наступил или прошёл (у долга без срока — дата долга + срок клуба) */
  calls: sees.handler(async () => isoDates(await callList())),
  /** Отметка «напомнили» (звонок или SMS): видно в списке, когда напоминали в последний раз */
  remind: manage.input(markRemindedSchema.extend({ id })).handler(({ input, context }) => {
    const { channel, outcome, promiseDate } = input;
    if (outcome === 'promised' && !promiseDate) throw new HttpError(400, 'Укажите, к какой дате обещали вернуть', 'VALIDATION', 'promiseDate');
    if (promiseDate && promiseDate < todayInBusinessTz()) throw new HttpError(400, 'Дата обещания не может быть в прошлом', 'VALIDATION', 'promiseDate');
    return markReminded(input.id, channel, outcome, promiseDate, context.user.id);
  }),
  /** Новый долг вручную («под запись») */
  create: manage.input(createDebtSchema).handler(({ input, context }) => createDebt(input, context.user)),
  /** Исправление ошибочного долга: только уменьшение, с причиной; в журнале — встречная запись */
  correct: manage
    .meta({
      guard: (u) => {
        if (!isManager(u)) throw new HttpError(403, 'Исправлять долг может только администратор или владелец', 'FORBIDDEN');
      },
    })
    .input(correctDebtSchema.extend({ id }))
    .handler(({ input: { id: debtId, ...d }, context }) => correctDebt(debtId, d, context.user)),
  /** Приём оплаты долга: частично или полностью, метод обязателен (иначе кассы не сойдутся) */
  pay: manage.input(payDebtSchema.extend({ id })).handler(({ input: { id: customerId, ...d }, context }) => payDebt(customerId, d, context.user.id)),
  /** Списать долг (вместо удаления): остаётся в истории и аудите; лимит у сотрудника */
  writeOff: manage
    .input(writeOffDebtSchema.extend({ id }))
    .handler(({ input: { id: customerId, ...d }, context }) => writeOffDebt(customerId, d, context.user)),
  /** Отмена ошибочного погашения (в аудит) */
  voidPayment: debts
    .meta({ perms: ['session.void'] })
    .input(z.object({ id, reason: z.string().default('') }))
    .handler(({ input, context }) => voidPayment(input.id, input.reason.slice(0, 200), context.user.id)),
  // Утверждение погашений владельцем («четыре глаза»): кассир принял оплату долга — владелец сверяет кассу и карту
  // и утверждает. Утверждённое окончательно.
  /** Погашения, которые ждут решения владельца */
  approvals: debts
    .meta({ perms: ['debts.approve', 'reports.view'] })
    .route({ method: 'GET' })
    .input(z.object({ status: z.enum(['open', 'approved']).default('open') }))
    .handler(async ({ input }) => isoDates(await listApprovals(input.status))),
  /** Утвердить погашение */
  approve: approve.input(approvePaymentsSchema).handler(({ input, context }) => approvePayments(input.paymentIds, context.user.id)),
  /** Оспорить погашение */
  dispute: approve
    .input(disputePaymentSchema.extend({ id }))
    .handler(({ input, context }) => disputePayment(input.id, input.note, context.user.id)),
};
