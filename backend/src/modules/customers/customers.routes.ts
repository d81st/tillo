import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, CUSTOMER_MONEY_PERMS, requirePerm, seesCustomerMoney } from '../../middleware/auth.js';
import { customerSchema, customerUpdateSchema } from './customers.schema.js';
import { listCustomers, getCustomerCard, createCustomer, updateCustomer, adoptCustomer } from './customers.service.js';

export const customersRouter = Router();
customersRouter.use(authRequired);

customersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limit = Math.min(Math.max(Number(req.query.limit ?? 20) || 20, 1), 200);
    const list = await listCustomers(q, limit);
    // Официант, мастер, повар выбирают клиента по имени — долг и лимит им не показываем
    res.json(seesCustomerMoney(req.user) ? list : list.map((c) => ({ ...c, debt: 0, personalLimit: null })));
  }),
);

customersRouter.get(
  '/:id(\\d+)',
  requirePerm(...CUSTOMER_MONEY_PERMS),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await getCustomerCard(id));
  }),
);

customersRouter.post(
  '/',
  requirePerm('session.start', 'debts.manage', 'settings.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(customerSchema, req.body);
    res.status(201).json(await createCustomer(b, req.user!));
  }),
);

customersRouter.put(
  '/:id(\\d+)',
  requirePerm('debts.manage', 'settings.manage', 'session.start'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(customerUpdateSchema, req.body);
    res.json(await updateCustomer(id, b, req.user!));
  }),
);

/** Клиент из другого бизнеса группы (общие клиенты): завести его карточку здесь и вернуть её id */
customersRouter.post(
  '/:id(\\d+)/adopt',
  asyncHandler(async (req, res) => {
    res.json(await adoptCustomer(parseId(req.params.id), req.user!));
  }),
);
