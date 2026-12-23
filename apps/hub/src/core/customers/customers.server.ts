import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { CUSTOMER_MONEY_PERMS, seesCustomerMoney } from '../../middleware/auth.js';
import { isoDates } from '../lib/iso.js';
import { customerSchema, customerUpdateSchema } from './customers.schema.js';
import { listCustomers, getCustomerCard, createCustomer, updateCustomer, adoptCustomer } from './customers.service.js';

const id = z.number().int().positive();
const customers = fn.meta({ live: ['customers'] });

/** Клиенты бизнеса (rpc.customers.*) */
export const customersFns = {
  /** Клиенты: поиск по имени и телефону */
  list: customers
    .route({ method: 'GET' })
    // Длинный ввод сервис обрезает сам (как прежний адрес); предел — только от мусора
    .input(z.object({ q: z.string().max(10_000).default(''), limit: z.number().int().min(1).max(200).default(20) }))
    .handler(async ({ input, context }) => {
      const list = isoDates(await listCustomers(input.q.trim(), input.limit));
      // Официант, мастер, повар выбирают клиента по имени — долг и лимит им не показываем
      return seesCustomerMoney(context.user) ? list : list.map((c) => ({ ...c, debt: 0, personalLimit: null }));
    }),
  /** Карточка клиента: долг, баллы и история */
  card: customers
    .meta({ perms: [...CUSTOMER_MONEY_PERMS] })
    .route({ method: 'GET' })
    .input(z.object({ id }))
    .handler(async ({ input }) => isoDates(await getCustomerCard(input.id))),
  /** Новый клиент; телефон не повторяется */
  create: customers
    .meta({ perms: ['session.start', 'debts.manage', 'settings.manage'] })
    .input(customerSchema)
    .handler(({ input, context }) => createCustomer(input, context.user)),
  /** Изменить клиента */
  update: customers
    .meta({ perms: ['debts.manage', 'settings.manage', 'session.start'] })
    .input(customerUpdateSchema.extend({ id }))
    .handler(({ input: { id: customerId, ...d }, context }) => updateCustomer(customerId, d, context.user)),
  /** Клиент из другого бизнеса группы (общие клиенты): завести его карточку здесь и вернуть её id */
  adopt: customers.input(z.object({ id })).handler(({ input, context }) => adoptCustomer(input.id, context.user)),
};
