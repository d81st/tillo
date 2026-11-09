import { createHash } from 'node:crypto';
import { config } from '../../config.js';

/**
 * Клиент Telegram Bot API. Токен — только из переменной окружения TELEGRAM_BOT_TOKEN,
 * в базе и логах его нет. Без токена бот выключен, остальное приложение работает как обычно.
 */

export interface TgResult {
  ok: boolean;
  result?: unknown;
  error_code?: number;
  description?: string;
}

export type TgSender = (method: string, body: Record<string, unknown>) => Promise<TgResult>;

const realSender: TgSender = async (method, body) => {
  const res = await fetch(`https://api.telegram.org/bot${config.telegramBotToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return (await res.json()) as TgResult;
};

let sender: TgSender = realSender;

/** Для тестов: подменить отправку (сеть не нужна) и, если нужно, имя бота */
export function setTelegramSender(s: TgSender | null, username?: string | null): void {
  sender = s ?? realSender;
  if (username !== undefined) botUsername = username;
}

export function telegramEnabled(): boolean {
  return !!config.telegramBotToken || sender !== realSender;
}

/** Вызов метода API. Ошибки сети не роняют сервер — возвращаются как ok: false */
export async function tg(method: string, body: Record<string, unknown>): Promise<TgResult> {
  if (!telegramEnabled()) return { ok: false, description: 'Бот не настроен' };
  try {
    return await sender(method, body);
  } catch (err) {
    return { ok: false, description: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Секрет вебхука: Telegram присылает его в заголовке X-Telegram-Bot-Api-Secret-Token.
 * Выводится из JWT_SECRET и токена — отдельную переменную заводить не нужно.
 */
export function webhookSecret(): string {
  return createHash('sha256').update(`${config.jwtSecret}:telegram:${config.telegramBotToken}`).digest('hex').slice(0, 48);
}

export function escapeHtml(t: string): string {
  return t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
}

let botUsername: string | null = null;

export function telegramBotUsername(): string | null {
  return botUsername;
}

/**
 * При старте: узнать имя бота, прописать вебхук на адрес сервера и меню команд.
 * Адрес — PUBLIC_URL или RENDER_EXTERNAL_URL (Render задаёт его сам).
 */
export async function setupTelegram(log = console.log): Promise<void> {
  if (!config.telegramBotToken) return;
  const me = await tg('getMe', {});
  if (!me.ok) {
    log(`Telegram: токен не принят (${me.description ?? 'нет ответа'})`);
    return;
  }
  botUsername = (me.result as { username?: string }).username ?? null;
  if (!config.publicUrl) {
    log('Telegram: не задан PUBLIC_URL — вебхук не установлен');
    return;
  }
  const params = {
    url: `${config.publicUrl.replace(/\/$/, '')}/api/telegram/webhook`,
    secret_token: webhookSecret(),
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false,
  };
  // При перезапуске два экземпляра ставят вебхук одновременно — Telegram отвечает 429; ждём и повторяем
  let hook = await tg('setWebhook', params);
  for (let i = 0; i < 3 && !hook.ok && hook.error_code === 429; i++) {
    const wait = Number((hook as TgResult & { parameters?: { retry_after?: number } }).parameters?.retry_after ?? 1);
    await new Promise((r) => setTimeout(r, (Math.min(wait, 10) + 1) * 1000));
    hook = await tg('setWebhook', params);
  }
  log(hook.ok ? `Telegram: бот @${botUsername} подключён` : `Telegram: вебхук не установлен (${hook.description})`);
  await tg('setMyCommands', {
    commands: [
      { command: 'book', description: 'Записаться в салон' },
      { command: 'visits', description: 'Мои записи' },
      { command: 'debts', description: 'Мои долги' },
      { command: 'history', description: 'История долгов и оплат' },
      { command: 'notify', description: 'Настроить уведомления' },
      { command: 'help', description: 'Помощь' },
    ],
  });
}
