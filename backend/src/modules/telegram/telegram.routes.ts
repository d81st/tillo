import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { authRequired } from '../../middleware/auth.js';
import { asyncHandler } from '../../middleware/errors.js';
import { telegramBotUsername, telegramEnabled, webhookSecret } from '../../lib/telegram.js';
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
