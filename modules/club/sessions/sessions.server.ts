import { fn, HttpError, isManager, MONEY_PERMS } from '@hub/kit';
import { notOwner } from './sessions.context.js';
import { cancelSessionSchema, unpaySessionSchema, closeSessionSchema } from './sessions.close.schema.js';
import { cancelSession, unpaySession, closeSession } from './sessions.close.service.js';
import { historySchema } from './sessions.history.schema.js';
import { sessionHistory } from './sessions.history.service.js';
import { customerSchema, extendSchema, moveSchema, sessionIdSchema, unextendSchema } from './sessions.live.schema.js';
import { extendSession, getSession, moveSession, pauseSession, previewClose, resumeSession, setSessionCustomer, unextendSession } from './sessions.live.service.js';
import { quoteSessionSchema, startSchema } from './sessions.start.schema.js';
import { quoteSession, startSession } from './sessions.start.service.js';

/**
 * Серверные функции сессий — касса клуба (учебник, глава 14): старт, идущая игра, оплата, отмена и история.
 * Игру ведут сотрудники смены: владелец не запускает, не ставит на паузу, не закрывает и не отменяет (notOwner —
 * до проверки прав, как было у адресов). Деньги считает только сервер, в одной транзакции; повтор того же нажатия
 * (тот же ключ повтора) не проведёт оплату дважды.
 */
const sessions = fn.meta({ module: 'stations', live: ['sessions'] });
/** Пауза, продолжение, клиент на ходу — кто запускает или закрывает игры */
const run = sessions.meta({ preGuard: notOwner, perms: ['session.start', 'session.close'] });
/** Продление, его отмена, перенос на другую точку — кто запускает игры */
const start = sessions.meta({ preGuard: notOwner, perms: ['session.start'] });

export const sessionsFns = {
  /** Предпросчёт при выборе лимита: «2 часа = 60 000 сум, до 13:22» / «15 000 сум = 30 минут» */
  quote: sessions.route({ method: 'GET' }).input(quoteSessionSchema).handler(({ input }) => quoteSession(input)),
  /** Старт на точке: лимит, клиент, предоплата (целиком или частью), по брони, с опозданием */
  start: sessions
    .meta({ perms: ['session.start'], invalid: 'Укажите точку' })
    .input(startSchema)
    .handler(({ input, context }) => {
      if (input.prepayPartial) {
        const part = (input.prepay?.payments ?? []).reduce((sum, x) => sum + x.amount, 0);
        if (input.prepay?.debt) throw new HttpError(400, 'Часть предоплаты — только наличными или картой', 'VALIDATION', 'prepay');
        if (part <= 0) throw new HttpError(400, 'Укажите, сколько клиент вносит сейчас', 'VALIDATION', 'prepay');
      }
      return startSession(input, context.user);
    }),
  /** Идущая сессия целиком: таймер, суммы, чеки бара */
  get: sessions.route({ method: 'GET' }).input(sessionIdSchema).handler(({ input }) => getSession(input.id)),
  /** Счёт без закрытия — для окна оплаты */
  preview: sessions.route({ method: 'GET' }).input(sessionIdSchema).handler(({ input }) => previewClose(input.id)),
  /** Пауза: время на паузе не оплачивается */
  pause: run.input(sessionIdSchema).handler(({ input }) => pauseSession(input.id)),
  /** Продолжить после паузы */
  resume: run.input(sessionIdSchema).handler(({ input }) => resumeSession(input.id)),
  /** Продление лимита (+30 мин): докупается блок по тарифу сессии */
  extend: start.input(extendSchema).handler(({ input, context }) => extendSession(input.id, input.minutes, context.user.id)),
  /** Убрать продление, нажатое по ошибке: только добавленное продлениями, купленное при старте не трогается */
  unextend: start.input(unextendSchema).handler(({ input, context }) => unextendSession(input.id, input.minutes, context.user.id)),
  /** Перенос на другую точку — вместе с чеками бара на сессии */
  move: start.meta({ invalid: 'Выберите точку' }).input(moveSchema).handler(({ input, context }) => moveSession(input.id, input.stationId, context.user.id)),
  /** Назначить клиента на ходу («Клиент — не указан») */
  setCustomer: run.input(customerSchema).handler(({ input: { id, ...b } }) => setSessionCustomer(id, b)),
  /** Закрыть с оплатой: сумма — на сервере; поменять сумму за время может только администратор */
  close: sessions
    .meta({ perms: ['session.close'], invalid: 'Укажите способ оплаты' })
    .input(closeSessionSchema)
    .handler(({ input: { id, ...b }, context }) => {
      if (b.amountFinal !== undefined && !isManager(context.user)) {
        throw new HttpError(403, 'Изменить сумму может только администратор', 'FORBIDDEN', 'amountFinal');
      }
      // Владелец сессии не закрывает (аварийной остановки владельцем больше нет)
      notOwner(context.user);
      return closeSession(id, b, context.user);
    }),
  /** Отмена ошибочного старта: работник — в первые 5 минут, с правом session.void — всегда */
  cancel: sessions
    .meta({ preGuard: notOwner, perms: ['session.start', 'session.void'] })
    .input(cancelSessionSchema)
    .handler(({ input, context }) => cancelSession(input.id, context.user, input.reason.slice(0, 200))),
  /** Отменить оплату закрытой сессии: деньги, долг, баллы и часы — обратно, сессия снова открыта на паузе. Пока смена не сдана */
  unpay: sessions
    .meta({ preGuard: notOwner, perms: ['session.void'] })
    .input(unpaySessionSchema)
    .handler(({ input, context }) => unpaySession(input.id, input.reason, context.user)),
  /** История: страница, поиск, фильтры; без права на отчёты — сегодня и свои смены */
  history: sessions
    .meta({ perms: [...MONEY_PERMS] })
    .route({ method: 'GET' })
    .input(historySchema)
    .handler(({ input, context }) => sessionHistory(input, context.user)),
};
