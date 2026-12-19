import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { NativeRoutes } from '../../http/native.js';
import { parseBody } from '../../middleware/errors.js';
import { ownerLinkUrl, ownerStatus, unlinkOwner, updateOwnerSettings } from './telegram.owner.js';
import { telegramBotUsername, telegramEnabled, webhookSecret } from './telegram.api.js';
import { handleUpdate, type TgUpdate } from './telegram.bot.js';

function secretOk(header: unknown): boolean {
  if (typeof header !== 'string') return false;
  const a = Buffer.from(header);
  const b = Buffer.from(webhookSecret());
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Telegram владельца: итоги дня по всем его бизнесам. Подключить — одноразовой ссылкой из приложения */
const ownerSettingsSchema = z.object({
  daily: z.boolean(),
  dailyHour: z.number().int().min(0).max(23),
  // Через сколько часов сессии предупреждать; 0 — не предупреждать
  longHours: z.number().int().refine((h) => h === 0 || (h >= 2 && h <= 24), 'От 2 до 24 часов или 0').optional(),
});

/** Бот: вебхук, сведения для сотрудников, Telegram владельца. Родные маршруты Fastify. */
export const telegramRoutes: NativeRoutes = (r) => {
  /** Вебхук: принимаем обновления только с секретом, который мы сами выдали Telegram */
  r.post('/webhook', { open: true }, async (req, reply) => {
    if (!telegramEnabled()) {
      reply.code(404);
      return { ok: false };
    }
    if (!secretOk(req.headers['x-telegram-bot-api-secret-token'])) {
      reply.code(401);
      return { ok: false };
    }
    try {
      await handleUpdate(req.body as TgUpdate);
    } catch (err) {
      // Отвечаем 200 всё равно: иначе Telegram будет бесконечно повторять то же обновление
      console.error('[telegram] ошибка обработки:', err instanceof Error ? err.message : err);
    }
    return { ok: true };
  });

  /** Для сотрудников: подключён ли бот и как его найти — ссылку клуб даёт клиентам */
  r.get('/info', {}, async (req) => {
    const username = telegramBotUsername();
    return {
      // Бот подключён на сервере, а у клуба включён модуль — иначе ссылку клиентам не показываем
      enabled: telegramEnabled() && !!username && !!req.user?.modules.includes('telegram'),
      configured: telegramEnabled() && !!username,
      username,
      link: username ? `https://t.me/${username}` : null,
    };
  });

  const ownerOnly = { perms: ['reports.view' as const] };
  r.get('/owner', ownerOnly, async (req) => ownerStatus(req.user!.id));
  r.post('/owner/link', ownerOnly, async (req) => ownerLinkUrl(req.user!.id));
  r.put('/owner', ownerOnly, async (req) => updateOwnerSettings(req.user!.id, parseBody(ownerSettingsSchema, req.body)));
  r.delete('/owner', ownerOnly, async (req) => unlinkOwner(req.user!.id));
};
