import { Router } from 'express';
import { requireModule } from '../../core/modules.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, can, requirePerm } from '../../middleware/auth.js';
import { openShiftSchema, cashMovementSchema, closeShiftSchema, confirmShiftSchema } from './shifts.schema.js';
import { handoverInfo, currentShift, openShift, addCashMovement, closeShift, confirmShift, listShifts, getShift } from './shifts.service.js';

export const shiftsRouter = Router();

shiftsRouter.use(authRequired, requireModule('shifts'));

/**
 * Что нужно знать, принимая смену: записка прошлой смены и чек-листы клуба.
 * Записку видит любой сотрудник клуба: её и пишут для следующего кассира.
 */

shiftsRouter.get(
  '/handover',
  asyncHandler(async (_req, res) => {
    res.json(await handoverInfo());
  }),
);

/** Текущая смена (или null) с живой сводкой */

shiftsRouter.get(
  '/current',
  asyncHandler(async (_req, res) => {
    res.json(await currentShift());
  }),
);

/** Открыть смену: работник сам, с наличными на начало */

shiftsRouter.post(
  '/open',
  requirePerm('shift.open'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      openShiftSchema,
      req.body,
      'Укажите наличные в кассе на начало смены',
    );
    res.status(201).json(await openShift(b, req.user!.id));
  }),
);

/** Инкассация / внесение наличных в течение смены */

shiftsRouter.post(
  '/cash-movements',
  requirePerm('shift.close', 'shift.confirm'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      cashMovementSchema,
      req.body,
    );
    res.status(201).json(await addCashMovement(b, req.user!.id));
  }),
);

/** Закрыть смену со сверкой наличных. Нельзя закрыть при активных сессиях. */

shiftsRouter.post(
  '/close',
  requirePerm('shift.close'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      closeShiftSchema,
      req.body,
      'Укажите фактические наличные',
    );
    res.json(await closeShift(b, req.user!));
  }),
);

/** Подтверждение смены админом; правка факта наличных пишется в аудит */

shiftsRouter.post(
  '/:id(\\d+)/confirm',
  requirePerm('shift.confirm'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      confirmShiftSchema,
      req.body,
    );
    res.json(await confirmShift(id, b, req.user!.id));
  }),
);

/** Список смен */
// Список смен: владелец/админ — все; кассир и оператор — только свои (только просмотр)

shiftsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const limit = Math.min(Number(req.query.limit ?? 30) || 30, 100);
    const offset = Math.max(Number(req.query.offset ?? 0) || 0, 0);
    const all = can(req.user, 'reports.view') || can(req.user, 'shift.confirm');
    res.json(await listShifts(limit, offset, all, req.user!.id));
  }),
);

shiftsRouter.get(
  '/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await getShift(id, req.user!));
  }),
);
