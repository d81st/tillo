import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { isManager, requirePerm } from '../../middleware/auth.js';
import { correctDebtSchema, createDebtSchema } from './debts.posting.schema.js';
import { correctDebt, createDebt } from './debts.posting.service.js';

export const postingRouter = Router();

// Исправление ошибочного долга: только уменьшение, с причиной; в журнале — встречная запись

postingRouter.post(
  '/:id(\\d+)/correct',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (!isManager(req.user)) throw new HttpError(403, 'Исправлять долг может только администратор или владелец', 'FORBIDDEN');
    const b = parseBody(
      correctDebtSchema,
      req.body,
    );
    res.json(await correctDebt(id, b, req.user!));
  }),
);

// Новый долг вручную («под запись»)

postingRouter.post(
  '/',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(createDebtSchema, req.body);
    res.status(201).json(await createDebt(b, req.user!));
  }),
);
