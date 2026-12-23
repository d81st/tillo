import { fn } from '@hub/kit';
import { z } from 'zod';
import { appNameSchema, creditLimitsSchema, pricesSchema, sessionsListSchema } from './pchall.schema.js';
import { createApp, listPcGuests, listPcSessions, listPcTopups, newAppCode, pcHallOverview, renameApp, revokeApp } from './pchall.service.js';
import { getPrices, savePrices } from './pchall.prices.service.js';
import { getCredit, saveCredit } from './pchall.credit.service.js';

const appId = z.object({ id: z.number().int().positive() });

/**
 * Серверные функции ПК-зала для экранов сайта (учебник, глава 21): подключённые кассы, компьютеры, смены, сессии,
 * пополнения и гости, прайс и лимиты долга. Обмен с самой кассой — адресами `/api/club-app` (pchall.device.ts).
 * Права — те же, что у адресов /api/pc-hall.
 */
const pchall = fn.meta({ module: 'pchall', live: ['pc-hall'] });
const see = pchall.meta({ perms: ['settings.manage', 'reports.view'] });
const reports = pchall.meta({ perms: ['reports.view'] });
const manage = pchall.meta({ perms: ['settings.manage'] });

export const pchallFns = {
  /** Кассы, компьютеры, итоги дня, балансы гостей, последние смены */
  overview: see.route({ method: 'GET' }).handler(() => pcHallOverview()),
  /** Сеансы ПК-зала, присланные кассой */
  sessions: reports
    .route({ method: 'GET' })
    .input(sessionsListSchema)
    .handler(({ input }) => listPcSessions(input.from, input.to)),
  /** Баланс гостей: пополнения и возвраты остатка */
  topups: reports
    .route({ method: 'GET' })
    .input(sessionsListSchema)
    .handler(({ input }) => listPcTopups(input.from, input.to)),
  /** Гости ПК-зала и их баланс */
  guests: reports.route({ method: 'GET' }).handler(() => listPcGuests()),
  /** Цены ПК-зала, которые сайт отдаёт кассе */
  prices: see.route({ method: 'GET' }).handler(() => getPrices()),
  /** Прайс зала: касса заберёт его при следующем обмене */
  savePrices: manage.input(pricesSchema).handler(({ input, context }) => savePrices(input, context.user.id)),
  /** Правила игры в долг в ПК-зале */
  credit: see.route({ method: 'GET' }).handler(() => getCredit()),
  /** Лимиты долга по уровням доверия: касса получит их при следующем обмене */
  saveCredit: manage.input(creditLimitsSchema).handler(({ input, context }) => saveCredit(input, context.user.id)),
  apps: {
    /** Подключить кассу: выдаёт код из 6 цифр */
    create: manage.input(appNameSchema).handler(({ input, context }) => createApp(input.name, context.user)),
    /** Новый код (переустановили кассу): прежний ключ перестаёт действовать */
    newCode: manage.input(appId).handler(({ input, context }) => newAppCode(input.id, context.user)),
    rename: manage.input(appId.extend(appNameSchema.shape)).handler(({ input, context }) => renameApp(input.id, input.name, context.user)),
    revoke: manage.input(appId).handler(({ input, context }) => revokeApp(input.id, context.user)),
  },
};
