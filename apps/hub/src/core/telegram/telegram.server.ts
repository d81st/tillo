import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { isoDates } from '../lib/iso.js';
import { ownerLinkUrl, ownerStatus, unlinkOwner, updateOwnerSettings } from './telegram.owner.js';
import { telegramBotUsername, telegramEnabled } from './telegram.api.js';

/** Telegram владельца: итоги дня по всем его бизнесам. Подключить — одноразовой ссылкой из приложения */
const ownerSettingsSchema = z.object({
  daily: z.boolean(),
  dailyHour: z.number().int().min(0).max(23),
  // Через сколько часов сессии предупреждать; 0 — не предупреждать
  longHours: z.number().int().refine((h) => h === 0 || (h >= 2 && h <= 24), 'От 2 до 24 часов или 0').optional(),
  // Вход в два шага: после пароля — код в этот Telegram
  loginCode: z.boolean().optional(),
});

const tg = fn.meta({ live: ['telegram'] });
const owner = tg.meta({ perms: ['reports.view'] });

/** Бот для экранов (rpc.telegram.*): сведения для сотрудников и Telegram владельца. Вебхук — адрес `telegram.routes.ts` */
export const telegramFns = {
  /** Для сотрудников: подключён ли бот и как его найти — ссылку клуб даёт клиентам */
  info: tg.route({ method: 'GET' }).handler(({ context }) => {
    const username = telegramBotUsername();
    return {
      // Бот подключён на сервере, а у клуба включён модуль — иначе ссылку клиентам не показываем
      enabled: telegramEnabled() && !!username && context.user.modules.includes('telegram'),
      configured: telegramEnabled() && !!username,
      username,
      link: username ? `https://t.me/${username}` : null,
    };
  }),
  owner: owner.route({ method: 'GET' }).handler(async ({ context }) => isoDates(await ownerStatus(context.user.id))),
  ownerLink: owner.handler(({ context }) => ownerLinkUrl(context.user.id)),
  saveOwner: owner.input(ownerSettingsSchema).handler(async ({ input, context }) => isoDates(await updateOwnerSettings(context.user.id, input))),
  unlinkOwner: owner.handler(async ({ context }) => isoDates(await unlinkOwner(context.user.id))),
};
