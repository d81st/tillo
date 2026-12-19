import { can, fn } from '@hub/kit';
import { cancelMembershipSchema, customerIdSchema, savePlanSchema, searchSchema, sellSchema } from './memberships.schema.js';
import { cancelMembership, customerMemberships, listMemberships, listPlans, savePlan, sellMembership } from './memberships.service.js';

/**
 * Серверные функции абонементов (учебник, глава 14): предоплаченные часы на клиенте. Тарифы — у того, кто ведёт
 * точки; продаёт кассир (принимает деньги); отменяет с возвратом — тот, кто может отменять операции.
 */
const memberships = fn.meta({ module: 'stations', live: ['memberships'] });
const desk = memberships.meta({ perms: ['session.close', 'session.start', 'reports.view'] });

export const membershipsFns = {
  /** Тарифы: управляющему — и скрытые */
  plans: memberships.route({ method: 'GET' }).handler(({ context }) => listPlans(can(context.user, 'stations.manage'))),
  /** Создать тариф (без id) или изменить */
  savePlan: memberships
    .meta({ perms: ['stations.manage'] })
    .input(savePlanSchema)
    .handler(({ input: { id, ...plan }, context }) => savePlan(id ?? null, plan, context.user.id)),
  /** Проданные абонементы, действующие сверху; поиск по имени или телефону */
  list: desk.route({ method: 'GET' }).input(searchSchema).handler(({ input }) => listMemberships(input.q)),
  /** Абонементы клиента */
  ofCustomer: desk.route({ method: 'GET' }).input(customerIdSchema).handler(({ input }) => customerMemberships(input.customerId)),
  /** Продать: деньги — предоплата в кассу */
  sell: memberships.meta({ perms: ['session.close'] }).input(sellSchema).handler(({ input, context }) => sellMembership(input, context.user)),
  /** Отменить с возвратом за остаток */
  cancel: memberships
    .meta({ perms: ['session.void'] })
    .input(cancelMembershipSchema)
    .handler(({ input: { id, ...rest }, context }) => cancelMembership(id, rest, context.user)),
};
