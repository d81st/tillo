import { timingSafeEqual } from 'node:crypto';
import type { NativeRoutes } from '../../http/native.js';
import { telegramEnabled, webhookSecret } from './telegram.api.js';
import { handleUpdate, type TgUpdate } from './telegram.bot.js';

function secretOk(header: unknown): boolean {
  if (typeof header !== 'string') return false;
  const a = Buffer.from(header);
  const b = Buffer.from(webhookSecret());
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Вебхук бота — адрес, который зовёт Telegram. Экраны зовут функции `telegram.server.ts`. Родные маршруты Fastify. */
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
};
