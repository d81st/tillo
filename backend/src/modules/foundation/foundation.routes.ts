import { Router } from 'express';
import { asyncHandler } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { foundationStatus, notConnected } from './foundation.service.js';

/** Основа лояльности, онлайн-оплаты и фискального чека. Подключения нет — только статус. */
export const foundationRouter = Router();
foundationRouter.use(authRequired, requirePerm('settings.manage', 'reports.view'));

foundationRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await foundationStatus());
  }),
);

foundationRouter.post(
  '/loyalty',
  asyncHandler(async () => {
    notConnected('Программа лояльности');
  }),
);

foundationRouter.post(
  '/online-payments',
  asyncHandler(async () => {
    notConnected('Онлайн-оплата');
  }),
);

foundationRouter.post(
  '/fiscal',
  asyncHandler(async () => {
    notConnected('Фискальный чек');
  }),
);
