import { assertPerm, can, fn, HttpError, todayInBusinessTz } from '@hub/kit';
import { canAll, canSeeAll } from './salon.access.js';
import { masterEarnings } from './salon.earnings.service.js';
import { cancelGiftInputSchema, listGiftsSchema, lookupGiftSchema, sellGiftSchema } from './salon.gifts.schema.js';
import { cancelGift, listGifts, lookupGift, sellGift } from './salon.gifts.service.js';
import { addPhotoSchema, colorNoteInputSchema, customerHistorySchema, photoIdSchema } from './salon.history.schema.js';
import { addColorNote, addPhoto, clientHistory, hidePhoto, photoBytes } from './salon.history.service.js';
import { saveMaterials } from './salon.materials.js';
import { cancelPassInputSchema, customerIdSchema, listPassesSchema, savePassPlanSchema, sellPassSchema } from './salon.passes.schema.js';
import { cancelPass, customerPasses, listPasses, listPassPlans, savePassPlan, sellPass } from './salon.passes.service.js';
import { addDayOffSchema, dayOffIdSchema, mastersDaySchema, saveScheduleInputSchema, slotsSchema } from './salon.schedule.schema.js';
import { addDayOff, listMasters, listSchedules, removeDayOff, saveSchedule, slotsFor } from './salon.schedule.service.js';
import { materialsInputSchema, saveServiceSchema } from './salon.services.schema.js';
import { createService, listServices, updateService } from './salon.services.service.js';
import { updateSalonSettingsSchema } from './salon.settings.schema.js';
import { getSalonSettings, updateSalonSettings } from './salon.settings.service.js';
import { cancelInputSchema, closeInputSchema, unpayInputSchema, createSchema, startInputSchema, updateInputSchema, visitIdSchema, visitsDaySchema } from './salon.visits.schema.js';
import { cancelVisit, closeVisit, unpayVisit, createVisit, finishVisit, getVisit, listVisits, startVisit, updateVisit } from './salon.visits.service.js';
import { z } from 'zod';

/**
 * Серверные функции салона (учебник, глава 18): услуги, мастера и их график, визиты, абонементы, сертификаты,
 * история клиента (краска и фото), заработок мастеров. Визит: запись к мастеру (booked) или живая очередь (waiting) →
 * у мастера (in_service) → закончил (finished) → оплачен (done); отмена и «не пришёл» — с причиной.
 * Права — те же, что у адресов /api/salon; мастер с visits.own видит и ведёт только своё.
 */
const salon = fn.meta({ module: 'salon', live: ['salon'] });
/** Ведут визиты: администратор и мастер (свои) */
const work = salon.meta({ perms: ['visits.manage', 'visits.own'] });
/** Услуги, абонементы, график — тот, кто ведёт услуги */
const manage = salon.meta({ perms: ['services.manage'] });
/** Краска и фото клиента пишет тот, кто ведёт визит или принимает оплату */
const write = salon.meta({ perms: ['visits.manage', 'visits.own', 'visits.pay'] });
/** Проданные абонементы и сертификаты видят касса и тот, кто смотрит отчёты */
const sold = salon.meta({ perms: ['visits.pay', 'visits.manage', 'reports.view'] }).route({ method: 'GET' });

export const salonFns = {
  services: {
    /** Услуги салона: цена, время, мастера */
    list: salon.route({ method: 'GET' }).handler(({ context }) => listServices(can(context.user, 'services.manage'))),
    /** Новая услуга (без id) или изменение */
    save: manage
      .input(saveServiceSchema)
      .handler(({ input: { id, ...d }, context }) => (id ? updateService(id, d, context.user.id) : createService(d, context.user.id))),
    /** Расход материалов на услугу: оплата визита спишет их со склада */
    saveMaterials: manage.input(materialsInputSchema).handler(({ input, context }) => saveMaterials(input.id, input.items, context.user.id)),
  },
  masters: {
    /** Мастера и их время на дату (по умолчанию — сегодня): кто работает, кто выходной, кто сейчас с клиентом */
    day: salon
      .route({ method: 'GET' })
      .input(mastersDaySchema)
      .handler(({ input }) => listMasters(input.date ?? todayInBusinessTz())),
    /** Свободное время: для записи кассиром и клиентом через бота */
    slots: work
      .route({ method: 'GET' })
      .input(slotsSchema)
      .handler(({ input }) =>
        slotsFor({
          date: input.date ?? todayInBusinessTz(),
          masterId: input.masterId,
          serviceIds: input.serviceIds ?? [],
          durationMin: input.durationMin ?? 30,
          excludeVisitId: input.excludeVisitId,
        }),
      ),
    /** Графики мастеров */
    schedules: salon.route({ method: 'GET' }).handler(() => listSchedules()),
    /** График мастера на неделю: у выходного часы пустые; custom: false — работать в часы салона */
    saveSchedule: manage.input(saveScheduleInputSchema).handler(({ input: { userId, ...b }, context }) => saveSchedule(userId, b, context.user.id)),
    /** Выходной, отпуск или другие часы на конкретную дату */
    addDayOff: manage.input(addDayOffSchema).handler(({ input, context }) => {
      if ((input.from === null) !== (input.to === null)) throw new HttpError(400, 'Укажите начало и конец или отметьте весь день', 'VALIDATION', 'from');
      if (input.from && input.to && input.to <= input.from) throw new HttpError(400, 'Конец позже начала', 'VALIDATION', 'to');
      if (input.day < todayInBusinessTz()) throw new HttpError(400, 'Эта дата уже прошла', 'VALIDATION', 'day');
      return addDayOff(input, context.user.id);
    }),
    /** Убрать выходной мастера */
    removeDayOff: manage.input(dayOffIdSchema).handler(({ input, context }) => removeDayOff(input.id, context.user.id)),
  },
  visits: {
    /** День салона: записи + живая очередь + кто у мастеров и ждёт оплаты. Мастер без права на всё — только своё */
    day: salon
      .route({ method: 'GET' })
      .input(visitsDaySchema)
      .handler(({ input, context }) => {
        if (!canSeeAll(context.user)) assertPerm(context.user, 'visits.own', 'Недостаточно прав для этого действия');
        return listVisits(context.user, input.date ?? todayInBusinessTz());
      }),
    /** Запись клиента */
    get: salon
      .route({ method: 'GET' })
      .input(visitIdSchema)
      .handler(({ input, context }) => getVisit(input.id, context.user)),
    /** Записать к мастеру на время или поставить в живую очередь; мастер записывает только к себе */
    create: work.input(createSchema).handler(({ input, context }) => {
      if (!canAll(context.user) && input.masterId !== context.user.id) throw new HttpError(403, 'Мастер записывает клиента только к себе', 'FORBIDDEN', 'masterId');
      return createVisit(input, context.user);
    }),
    /** Поменять услуги, мастера, время, клиента — пока визит не оплачен */
    update: work.input(updateInputSchema).handler(({ input: { id, ...d }, context }) => updateVisit(id, d, context.user)),
    /** Клиент сел к мастеру: из записи или очереди; мастер из очереди «к любому» берёт клиента себе */
    start: work.input(startInputSchema).handler(({ input: { id, ...b }, context }) => startVisit(id, b, context.user)),
    /** Мастер закончил — клиент идёт платить */
    finish: work.input(visitIdSchema).handler(({ input, context }) => finishVisit(input.id, context.user)),
    /** Оплата: услуги + товары − скидка; мастеру — процент от услуг */
    close: salon
      .meta({ perms: ['visits.pay'], invalid: 'Укажите способ оплаты' })
      .input(closeInputSchema)
      .handler(({ input: { id, ...b }, context }) => closeVisit(id, b, context.user)),
    /** Отменить оплату: деньги, долг, баллы, абонемент и материалы — обратно, визит снова ждёт оплаты. Пока смена не сдана */
    unpay: salon.meta({ perms: ['visits.void'] }).input(unpayInputSchema).handler(({ input, context }) => unpayVisit(input.id, input.reason, context.user)),
    /** Отмена записи / «не пришёл» — пока клиент не оплатил */
    cancel: work.input(cancelInputSchema).handler(({ input: { id, ...b }, context }) => cancelVisit(id, b, context.user)),
  },
  passes: {
    /** Виды абонементов салона */
    plans: salon.route({ method: 'GET' }).handler(({ context }) => listPassPlans(can(context.user, 'services.manage'))),
    /** Тариф абонемента: новый (без id) или изменение */
    savePlan: manage.input(savePassPlanSchema).handler(({ input: { id, ...plan } }) => savePassPlan(id ?? null, plan)),
    /** Абонементы клиента */
    ofCustomer: salon
      .meta({ perms: ['visits.pay', 'visits.manage', 'reports.view'] })
      .route({ method: 'GET' })
      .input(customerIdSchema)
      .handler(({ input }) => customerPasses(input.customerId)),
    /** Проданные абонементы: сколько визитов осталось; поиск по клиенту */
    list: sold.input(listPassesSchema).handler(({ input }) => listPasses(input.q)),
    /** Продать абонемент */
    sell: salon.meta({ perms: ['visits.pay'] }).input(sellPassSchema).handler(({ input, context }) => sellPass(input, context.user)),
    /** Отменить абонемент: деньги за оставшиеся визиты — клиенту */
    cancel: salon.meta({ perms: ['visits.void'] }).input(cancelPassInputSchema).handler(({ input: { id, ...d }, context }) => cancelPass(id, d, context.user)),
  },
  gifts: {
    /** Найти сертификат по коду — для оплаты визита им */
    lookup: salon
      .meta({ perms: ['visits.pay', 'visits.manage'] })
      .route({ method: 'GET' })
      .input(lookupGiftSchema)
      .handler(async ({ input }) => {
        const card = await lookupGift(input.code);
        if (!card) throw new HttpError(404, 'Сертификат не найден или уже использован');
        return card;
      }),
    /** Проданные сертификаты: сколько осталось. Код — только последние знаки; найти можно и по коду целиком */
    list: sold.input(listGiftsSchema).handler(({ input }) => listGifts(input.q)),
    /** Продать подарочный сертификат */
    sell: salon.meta({ perms: ['visits.pay'] }).input(sellGiftSchema).handler(({ input, context }) => sellGift(input, context.user)),
    /** Отменить сертификат: остаток — клиенту */
    cancel: salon.meta({ perms: ['visits.void'] }).input(cancelGiftInputSchema).handler(({ input: { id, ...d }, context }) => cancelGift(id, d, context.user)),
  },
  history: {
    /** Краска и фото клиента: смотрят все в салоне */
    get: salon
      .route({ method: 'GET' })
      .input(customerHistorySchema)
      .handler(({ input, context }) => clientHistory(input.id, context.user)),
    /** Записать формулу окрашивания */
    addColor: write.input(colorNoteInputSchema).handler(({ input: { id, ...d }, context }) => addColorNote(id, d, context.user)),
    /** Фото клиента — файл во входе (multipart); сжимает экран, сервер проверяет размер и тип */
    addPhoto: write.input(addPhotoSchema).handler(async ({ input, context }) =>
      addPhoto(input.id, Buffer.from(await input.photo.arrayBuffer()), input.visitId ?? null, context.user),
    ),
    /** Само фото — файл в ответе; в кэше браузера час, только для этого входа */
    photo: salon
      .route({ method: 'GET' })
      .input(photoIdSchema)
      .handler(async ({ input, context }) => {
        const bytes = await photoBytes(input.id);
        context.reply.header('Cache-Control', 'private, max-age=3600');
        return new File([new Uint8Array(bytes)], `photo-${input.id}.jpg`, { type: 'image/jpeg' });
      }),
    /** Скрыть фото работы */
    hidePhoto: write.input(photoIdSchema).handler(({ input, context }) => hidePhoto(input.id, context.user)),
  },
  /** Сколько мастер заработал за период: процент от оплаченных услуг. Мастер видит только себя */
  earnings: salon
    .route({ method: 'GET' })
    .input(z.object({ from: z.string().max(10).optional(), to: z.string().max(10).optional() }))
    .handler(({ input, context }) => {
      const all = can(context.user, 'reports.view') || canAll(context.user);
      if (!all) assertPerm(context.user, 'visits.own', 'Недостаточно прав для этого действия');
      return masterEarnings(context.user, all, input.from ?? null, input.to ?? null);
    }),
  settings: {
    /** Настройки салона */
    get: salon.route({ method: 'GET' }).handler(() => getSalonSettings()),
    /** Сохранить настройки салона */
    save: salon
      .meta({ perms: ['settings.manage', 'services.manage'] })
      .input(updateSalonSettingsSchema)
      .handler(({ input, context }) => updateSalonSettings(input, context.user)),
  },
};
