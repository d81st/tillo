import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../../middleware/errors.js';
import { requirePerm } from '../../../middleware/auth.js';
import { notOwner } from './sessions.context.js';
import { extendSessionSchema, unextendSessionSchema, moveSessionSchema, setSessionCustomerSchema } from './sessions.live.schema.js';
import { getSession, previewClose, pauseSession, resumeSession, extendSession, unextendSession, moveSession, setSessionCustomer } from './sessions.live.service.js';

export const liveRouter = Router();

// Активная сессия целиком: таймер, суммы, чеки бара

liveRouter.get(
  '/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await getSession(id));
  }),
);

// Предпросмотр суммы без закрытия (для диалога оплаты)

liveRouter.get(
  '/:id(\\d+)/preview',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await previewClose(id));
  }),
);

// Пауза: время на паузе не оплачивается

liveRouter.post(
  '/:id(\\d+)/pause',
  notOwner,
  requirePerm('session.start', 'session.close'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await pauseSession(id));
  }),
);

liveRouter.post(
  '/:id(\\d+)/resume',
  notOwner,
  requirePerm('session.start', 'session.close'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await resumeSession(id));
  }),
);

// Продление лимита (+30 мин и т.п.): докупается блок по тарифу сессии

liveRouter.post(
  '/:id(\\d+)/extend',
  notOwner,
  requirePerm('session.start'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { minutes } = parseBody(extendSessionSchema, req.body);
    res.json(await extendSession(id, minutes, req.user!.id));
  }),
);

// Убрать продление (нажали «+30 минут» по ошибке): только добавленное продлениями, купленное при старте не трогаем

liveRouter.post(
  '/:id(\\d+)/unextend',
  notOwner,
  requirePerm('session.start'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { minutes } = parseBody(unextendSessionSchema, req.body);
    res.json(await unextendSession(id, minutes, req.user!.id));
  }),
);

// Перенос на другую точку: вместе с привязанными продажами (они висят на сессии)

liveRouter.post(
  '/:id(\\d+)/move',
  notOwner,
  requirePerm('session.start'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { stationId } = parseBody(moveSessionSchema, req.body, 'Выберите точку');
    res.json(await moveSession(id, stationId, req.user!.id));
  }),
);

// Назначить клиента на ходу («Клиент — не указан» кликабелен)

liveRouter.post(
  '/:id(\\d+)/customer',
  notOwner,
  requirePerm('session.start', 'session.close'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      setSessionCustomerSchema,
      req.body,
    );
    res.json(await setSessionCustomer(id, b));
  }),
);
