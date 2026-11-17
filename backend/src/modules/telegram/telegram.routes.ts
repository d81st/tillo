import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { asyncHandler, parseBody } from '../../middleware/errors.js';
import { ownerLinkUrl, ownerStatus, unlinkOwner, updateOwnerSettings } from './telegram.owner.js';
import { telegramBotUsername, telegramEnabled, webhookSecret } from './telegram.api.js';
import { handleUpdate, type TgUpdate } from './telegram.bot.js';

export const telegramRouter = Router();

function secretOk(header: unknown): boolean {
  if (typeof header !== 'string') return false;
  const a = Buffer.from(header);
  const b = Buffer.from(webhookSecret());
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Вебхук: принимаем обновления только с секретом, который мы сами выдали Telegram */
telegramRouter.post(
  '/webhook',
  asyncHandler(async (req, res) => {
    if (!telegramEnabled()) {
      res.status(404).json({ ok: false });
      return;
    }
    if (!secretOk(req.headers['x-telegram-bot-api-secret-token'])) {
      res.status(401).json({ ok: false });
      return;
    }
    try {
      await handleUpdate(req.body as TgUpdate);
    } catch (err) {
      // Отвечаем 200 всё равно: иначе Telegram будет бесконечно повторять то же обновление
      console.error('[telegram] ошибка обработки:', err instanceof Error ? err.message : err);
    }
    res.json({ ok: true });
  }),
);

/** Для сотрудников: подключён ли бот и как его найти — ссылку клуб даёт клиентам */
telegramRouter.get('/info', authRequired, (req, res) => {
  const username = telegramBotUsername();
  res.json({
    // Бот подключён на сервере, а у клуба включён модуль — иначе ссылку клиентам не показываем
    enabled: telegramEnabled() && !!username && !!req.user?.modules.includes('telegram'),
    configured: telegramEnabled() && !!username,
    username,
    link: username ? `https://t.me/${username}` : null,
  });
});

/** Telegram владельца: итоги дня по всем его бизнесам. Подключить — одноразовой ссылкой из приложения */
const ownerSettingsSchema = z.object({
  daily: z.boolean(),
  dailyHour: z.number().int().min(0).max(23),
  // Через сколько часов сессии предупреждать; 0 — не предупреждать
  longHours: z.number().int().refine((h) => h === 0 || (h >= 2 && h <= 24), 'От 2 до 24 часов или 0').optional(),
});
const ownerOnly = [authRequired, requirePerm('reports.view')];
telegramRouter.get('/owner', ...ownerOnly, asyncHandler(async (req, res) => res.json(await ownerStatus(req.user!.id))));
telegramRouter.post('/owner/link', ...ownerOnly, asyncHandler(async (req, res) => res.json(await ownerLinkUrl(req.user!.id))));
telegramRouter.put('/owner', ...ownerOnly, asyncHandler(async (req, res) => res.json(await updateOwnerSettings(req.user!.id, parseBody(ownerSettingsSchema, req.body)))));
telegramRouter.delete('/owner', ...ownerOnly, asyncHandler(async (req, res) => res.json(await unlinkOwner(req.user!.id))));
