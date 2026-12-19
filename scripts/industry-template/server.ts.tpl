import { fn } from '@hub/kit';
import { listQuery, payItemSchema, saveItemSchema, statusSchema } from './__KEY__.schema.js';
import { create__PASCAL__, list__PASCAL__, pay__PASCAL__, setStatus__PASCAL__, update__PASCAL__ } from './__KEY__.service.js';

/**
 * Серверные функции «__LABEL__»: записи ведут те, у кого право «__KEY__.manage», деньги принимают с правом «__KEY__.pay».
 * Вызов на экране — rpc.__KEY__.<функция>() (учебник, главы 6–7).
 */
const __KEY__ = fn.meta({ module: '__KEY__', live: ['__KEY__'] });
const manage = __KEY__.meta({ perms: ['__KEY__.manage'] });

export const __KEY__Fns = {
  list: __KEY__
    .meta({ perms: ['__KEY__.manage', '__KEY__.pay', 'reports.view'] })
    .route({ method: 'GET' })
    .input(listQuery)
    .handler(({ input }) => list__PASCAL__(input)),
  /** Новая запись (без id) или изменение */
  save: manage
    .input(saveItemSchema)
    .handler(({ input: { id, ...d }, context }) => (id ? update__PASCAL__(id, d, context.user) : create__PASCAL__(d, context.user))),
  setStatus: manage.input(statusSchema).handler(({ input, context }) => setStatus__PASCAL__(input.id, input.status, context.user)),
  /** Оплата в общую кассу смены; больше остатка принять нельзя */
  pay: __KEY__
    .meta({ perms: ['__KEY__.pay'] })
    .input(payItemSchema)
    .handler(({ input: { id, ...d }, context }) => pay__PASCAL__(id, d, context.user)),
};
