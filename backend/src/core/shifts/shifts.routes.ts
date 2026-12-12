import type { FastifyRequest } from 'fastify';
import { withDefaults, type NativeRoutes } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { can, seesShiftMoney } from '../../middleware/auth.js';
import { openShiftSchema, cashMovementSchema, closeShiftSchema, confirmShiftSchema } from './shifts.schema.js';
import { handoverInfo, currentShift, openShift, addCashMovement, closeShift, confirmShift, listShifts, getShift } from './shifts.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** Смены кассы: открытие, движения наличных, закрытие со сверкой и подтверждение. Родные маршруты Fastify. */
export const shiftsRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { module: 'shifts' });

  /**
   * Что нужно знать, принимая смену: записка прошлой смены и чек-листы клуба.
   * Записку видит любой сотрудник клуба: её и пишут для следующего кассира.
   */
  r.get('/handover', {}, async () => handoverInfo());

  /** Текущая смена (или null) с живой сводкой */
  r.get('/current', {}, async (req) => {
    const out = await currentShift();
    const s = out.shift;
    // Без кассовых прав — только то, что смена открыта, и кем: суммы кассы мастеру и официанту не нужны
    return s && !seesShiftMoney(req.user) ? { shift: { id: s.id, status: s.status, openedAt: s.openedAt, openedBy: s.openedBy } } : out;
  });

  /** Открыть смену: работник сам, с наличными на начало */
  r.post('/open', { perms: ['shift.open'] }, async (req, reply) => {
    const out = await openShift(parseBody(openShiftSchema, req.body, 'Укажите наличные в кассе на начало смены'), req.user!.id);
    reply.code(201);
    return out;
  });

  /** Инкассация / внесение наличных в течение смены */
  r.post('/cash-movements', { perms: ['shift.close', 'shift.confirm'] }, async (req, reply) => {
    const out = await addCashMovement(parseBody(cashMovementSchema, req.body), req.user!.id);
    reply.code(201);
    return out;
  });

  /** Закрыть смену со сверкой наличных. Нельзя закрыть при активных сессиях. */
  r.post('/close', { perms: ['shift.close'] }, async (req) => closeShift(parseBody(closeShiftSchema, req.body, 'Укажите фактические наличные'), req.user!));

  /** Подтверждение смены админом; правка факта наличных пишется в аудит */
  r.post('/:id(^\\d+$)/confirm', { perms: ['shift.confirm'] }, async (req) => {
    const sid = id(req);
    return confirmShift(sid, parseBody(confirmShiftSchema, req.body), req.user!.id);
  });

  // Список смен: владелец/админ — все; кассир и оператор — только свои (только просмотр)
  r.get('/', {}, async (req) => {
    const q = req.query as Record<string, unknown>;
    const limit = Math.min(Math.max(Number(q.limit ?? 30) || 30, 1), 100);
    const offset = Math.max(Number(q.offset ?? 0) || 0, 0);
    const all = can(req.user, 'reports.view') || can(req.user, 'shift.confirm');
    return listShifts(limit, offset, all, req.user!.id);
  });

  r.get('/:id(^\\d+$)', {}, async (req) => getShift(id(req), req.user!));
};
