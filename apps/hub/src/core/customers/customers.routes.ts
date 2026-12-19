import type { FastifyRequest } from 'fastify';
import type { NativeRoutes } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { CUSTOMER_MONEY_PERMS, seesCustomerMoney } from '../../middleware/auth.js';
import { customerSchema, customerUpdateSchema } from './customers.schema.js';
import { listCustomers, getCustomerCard, createCustomer, updateCustomer, adoptCustomer } from './customers.service.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** Клиенты бизнеса. Родные маршруты Fastify. */
export const customersRoutes: NativeRoutes = (r) => {
  r.get('/', {}, async (req) => {
    const query = req.query as Record<string, unknown>;
    const q = typeof query.q === 'string' ? query.q.trim() : '';
    const limit = Math.min(Math.max(Number(query.limit ?? 20) || 20, 1), 200);
    const list = await listCustomers(q, limit);
    // Официант, мастер, повар выбирают клиента по имени — долг и лимит им не показываем
    return seesCustomerMoney(req.user) ? list : list.map((c) => ({ ...c, debt: 0, personalLimit: null }));
  });
  r.get('/:id(^\\d+$)', { perms: [...CUSTOMER_MONEY_PERMS] }, async (req) => getCustomerCard(p(req)));
  r.post('/', { perms: ['session.start', 'debts.manage', 'settings.manage'] }, async (req, reply) => {
    const b = parseBody(customerSchema, req.body);
    const out = await createCustomer(b, req.user!);
    reply.code(201);
    return out;
  });
  r.put('/:id(^\\d+$)', { perms: ['debts.manage', 'settings.manage', 'session.start'] }, async (req) => {
    const id = p(req);
    return updateCustomer(id, parseBody(customerUpdateSchema, req.body), req.user!);
  });
  /** Клиент из другого бизнеса группы (общие клиенты): завести его карточку здесь и вернуть её id */
  r.post('/:id(^\\d+$)/adopt', {}, async (req) => adoptCustomer(p(req), req.user!));
};
