import { can, fn, seesShiftMoney } from '@hub/kit';
import { cashMovementSchema, closeShiftSchema, confirmShiftSchema, listShiftsSchema, openShiftSchema, shiftIdSchema } from './shifts.schema.js';
import { addCashMovement, closeShift, confirmShift, currentShift, getShift, handoverInfo, listShifts, openShift, waitingShifts } from './shifts.service.js';
import type { ShiftSummary } from './shifts.types.js';

/**
 * Серверные функции «Смены» (учебник, глава 9): открытие, движения наличных, сдача со сверкой, подтверждение,
 * история. Модуль shifts; права смены — в ядре (деньги принимают и без модуля). Тема живых данных — shifts;
 * продажи и расходы отмечают свои темы сами.
 */
const shifts = fn.meta({ module: 'shifts', live: ['shifts'] });

export const shiftsFns = {
  /** Что нужно знать, принимая смену: записка прошлой смены и чек-листы. Видит любой сотрудник; сколько оставили в кассе — кто открывает смену */
  handover: shifts.route({ method: 'GET' }).handler(({ context }) => handoverInfo(can(context.user, 'shift.open') || can(context.user, 'shift.confirm'))),

  /** Сданные смены, которые ждут подтверждения этим сотрудником, — с недостачей в деньгах и товаре */
  waiting: shifts.meta({ perms: ['shift.confirm'] }).route({ method: 'GET' }).handler(({ context }) => waitingShifts(context.user)),

  /**
   * Текущая смена (или null) с живой сводкой. Без кассовых прав — только что смена открыта и кем: суммы кассы мастеру
   * и официанту не нужны (тип ответа тот же — экран без прав денег не показывает).
   */
  current: shifts.route({ method: 'GET' }).handler(async ({ context }) => {
    const out = await currentShift();
    const s = out.shift;
    if (!s || seesShiftMoney(context.user)) return out;
    return { shift: { id: s.id, status: s.status, openedAt: s.openedAt, openedBy: s.openedBy } as ShiftSummary };
  }),

  /** Открыть смену: работник сам, с наличными на начало */
  open: shifts.meta({ perms: ['shift.open'] }).input(openShiftSchema).handler(({ input, context }) => openShift(input, context.user.id)),

  /** Инкассация или внесение наличных в течение смены */
  cashMovement: shifts
    .meta({ perms: ['shift.close', 'shift.confirm'] })
    .input(cashMovementSchema)
    .handler(({ input, context }) => addCashMovement(input, context.user.id)),

  /** Сдать смену со сверкой наличных, ревизией бара и запиской следующей смене */
  close: shifts.meta({ perms: ['shift.close'] }).input(closeShiftSchema).handler(({ input, context }) => closeShift(input, context.user)),

  /** Принять сданную смену (другой человек); правка факта наличных — в аудит */
  confirm: shifts
    .meta({ perms: ['shift.confirm'] })
    .input(confirmShiftSchema)
    .handler(({ input: { id, ...rest }, context }) => confirmShift(id, rest, context.user)),

  /** История смен: управляющему — все, кассиру и оператору — только свои */
  list: shifts
    .route({ method: 'GET' })
    .input(listShiftsSchema)
    .handler(({ input, context }) => listShifts(input.limit, input.offset, can(context.user, 'reports.view') || can(context.user, 'shift.confirm'), context.user.id)),

  /** Одна смена: свою прошлую сотрудник видит, чужие — с правом отчётов или подтверждения */
  get: shifts.route({ method: 'GET' }).input(shiftIdSchema).handler(({ input, context }) => getShift(input.id, context.user)),
};
