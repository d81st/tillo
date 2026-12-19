import type { NativeRouter } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { todayInBusinessTz } from '../lib/clock.js';
import { markRemindedSchema } from './debts.calls.schema.js';
import { callList, markReminded } from './debts.calls.service.js';

export function callsRoutes(r: NativeRouter) {
  // Кому позвонить: срок возврата наступил или прошёл (у долга без срока — дата долга + срок клуба)
  r.get('/calls', { perms: ['debts.manage', 'reports.view'] }, async () => callList());

  // Отметка «напомнили» (звонок или SMS): видно в списке, когда напоминали в последний раз
  r.post('/customers/:id(^\\d+$)/reminded', { perms: ['debts.manage'] }, async (req) => {
    const id = parseId((req.params as Record<string, string>).id);
    const { channel, outcome, promiseDate } = parseBody(markRemindedSchema, req.body ?? {});
    if (outcome === 'promised' && !promiseDate) throw new HttpError(400, 'Укажите, к какой дате обещали вернуть', 'VALIDATION', 'promiseDate');
    if (promiseDate && promiseDate < todayInBusinessTz()) throw new HttpError(400, 'Дата обещания не может быть в прошлом', 'VALIDATION', 'promiseDate');
    return markReminded(id, channel, outcome, promiseDate, req.user!.id);
  });
}
