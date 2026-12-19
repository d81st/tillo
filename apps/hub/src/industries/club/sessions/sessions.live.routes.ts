import type { FastifyRequest } from 'fastify';
import type { NativeRouter, RouteOptions } from '../../../http/native.js';
import { parseBody, parseId } from '../../../middleware/errors.js';
import { notOwner } from './sessions.context.js';
import { extendSessionSchema, unextendSessionSchema, moveSessionSchema, setSessionCustomerSchema } from './sessions.live.schema.js';
import { getSession, previewClose, pauseSession, resumeSession, extendSession, unextendSession, moveSession, setSessionCustomer } from './sessions.live.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);
/** Ведут игру сотрудники смены: владелец — нет (проверка до прав, как у Express) */
const RUN: RouteOptions = { preGuard: notOwner, perms: ['session.start', 'session.close'] };
const START: RouteOptions = { preGuard: notOwner, perms: ['session.start'] };

export function liveRoutes(r: NativeRouter) {
  // Активная сессия целиком: таймер, суммы, чеки бара
  r.get('/:id(^\\d+$)', {}, async (req) => getSession(id(req)));
  // Предпросмотр суммы без закрытия (для диалога оплаты)
  r.get('/:id(^\\d+$)/preview', {}, async (req) => previewClose(id(req)));
  // Пауза: время на паузе не оплачивается
  r.post('/:id(^\\d+$)/pause', RUN, async (req) => pauseSession(id(req)));
  r.post('/:id(^\\d+$)/resume', RUN, async (req) => resumeSession(id(req)));
  // Продление лимита (+30 мин и т.п.): докупается блок по тарифу сессии
  r.post('/:id(^\\d+$)/extend', START, async (req) => extendSession(id(req), parseBody(extendSessionSchema, req.body).minutes, req.user!.id));
  // Убрать продление (нажали «+30 минут» по ошибке): только добавленное продлениями, купленное при старте не трогаем
  r.post('/:id(^\\d+$)/unextend', START, async (req) => unextendSession(id(req), parseBody(unextendSessionSchema, req.body).minutes, req.user!.id));
  // Перенос на другую точку: вместе с привязанными продажами (они висят на сессии)
  r.post('/:id(^\\d+$)/move', START, async (req) => moveSession(id(req), parseBody(moveSessionSchema, req.body, 'Выберите точку').stationId, req.user!.id));
  // Назначить клиента на ходу («Клиент — не указан» кликабелен)
  r.post('/:id(^\\d+$)/customer', RUN, async (req) => setSessionCustomer(id(req), parseBody(setSessionCustomerSchema, req.body)));
}
