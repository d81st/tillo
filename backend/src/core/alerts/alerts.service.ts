import { config } from '../../config.js';
import { escapeHtml, tg } from '../telegram/index.js';
import type { FailureContext } from './alerts.types.js';

/**
 * Сообщения о сбоях сервера в группу Telegram (ALERT_TELEGRAM_CHAT_ID; бот — TELEGRAM_BOT_TOKEN).
 * Без сторонних сервисов: сбой видно сразу, а не только в журнале Render.
 * Одна и та же ошибка не шлётся чаще раза в 15 минут — потом приходит «повторялась N раз»;
 * всего не больше 20 сообщений в час, чтобы лавина ошибок не завалила группу.
 * В сообщение не попадают тело запроса и строка запроса — только адрес, номер бизнеса и сотрудника.
 */
const REPEAT_MS = 15 * 60_000;
const HOUR_LIMIT = 20;

interface Seen {
  lastSentAt: number;
  /** Сколько раз повторилась с последнего сообщения */
  suppressed: number;
}
const seen = new Map<string, Seen>();
let hourStart = 0;
let sentThisHour = 0;
let droppedThisHour = 0;

export function alertsEnabled(): boolean {
  return !!config.alertChatId;
}

function describe(err: unknown): { name: string; message: string; stack: string[] } {
  if (err instanceof Error) {
    const stack = (err.stack ?? '')
      .split('\n')
      .slice(1)
      .map((l) => l.trim().replace(/^at /, '').replace(/\(?file:\/\/\/?[^)]*?\/(src|dist)\//, '($1/'))
      .filter((l) => !l.includes('node_modules') && !l.startsWith('node:'))
      .slice(0, 3);
    return { name: err.name, message: err.message, stack };
  }
  return { name: 'Error', message: String(err), stack: [] };
}

function stamp(d = new Date()): string {
  return new Intl.DateTimeFormat('ru-RU', { timeZone: config.businessTimezone, dateStyle: 'short', timeStyle: 'medium' }).format(d);
}

/** Текст сообщения (отдельно — для теста) */
export function failureText(where: string, err: unknown, ctx: FailureContext = {}, repeats = 0): string {
  const e = describe(err);
  const version = (process.env.RENDER_GIT_COMMIT ?? '').slice(0, 7);
  const lines = [
    `🔴 <b>Сбой Tillo</b> — ${escapeHtml(where)}`,
    `<code>${escapeHtml(`${e.name}: ${e.message}`.slice(0, 500))}</code>`,
  ];
  if (ctx.method || ctx.path) lines.push(`Запрос: ${escapeHtml(`${ctx.method ?? ''} ${ctx.path ?? ''}`.trim())}`);
  const who = [ctx.businessId ? `бизнес #${ctx.businessId}` : '', ctx.userId ? `сотрудник #${ctx.userId}` : ''].filter(Boolean).join(', ');
  if (who) lines.push(`Кто: ${who}`);
  if (ctx.requestId) lines.push(`Номер запроса: <code>${escapeHtml(ctx.requestId)}</code>`);
  if (e.stack.length) lines.push(`<pre>${escapeHtml(e.stack.join('\n'))}</pre>`);
  if (repeats > 0) lines.push(`Повторялась ещё ${repeats} раз за последние 15 минут`);
  lines.push(`${stamp()}${version ? ` · версия ${version}` : ''}`);
  return lines.join('\n');
}

/**
 * Сообщить о сбое. Никогда не бросает и не ждёт дольше отправки:
 * вызывать можно из обработчика ошибок и фоновых задач.
 */
export async function reportFailure(where: string, err: unknown, ctx: FailureContext = {}): Promise<void> {
  if (!alertsEnabled()) return;
  try {
    const now = Date.now();
    const e = describe(err);
    const sig = `${where}|${e.name}|${e.message.slice(0, 200)}|${ctx.method ?? ''} ${ctx.path?.replace(/\/\d+/g, '/:id') ?? ''}`;
    const s = seen.get(sig);
    if (s && now - s.lastSentAt < REPEAT_MS) {
      s.suppressed++;
      return;
    }
    if (now - hourStart >= 3_600_000) {
      if (droppedThisHour > 0) {
        await tg('sendMessage', { chat_id: config.alertChatId, text: `⚠️ За прошлый час не отправлено ещё ${droppedThisHour} сообщений о сбоях — смотрите журнал Render.` });
      }
      hourStart = now;
      sentThisHour = 0;
      droppedThisHour = 0;
    }
    if (sentThisHour >= HOUR_LIMIT) {
      droppedThisHour++;
      return;
    }
    sentThisHour++;
    seen.set(sig, { lastSentAt: now, suppressed: 0 });
    if (seen.size > 500) seen.delete(seen.keys().next().value!);
    const r = await tg('sendMessage', {
      chat_id: config.alertChatId,
      text: failureText(where, err, ctx, s?.suppressed ?? 0),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    });
    if (!r.ok) console.error('[alerts] Telegram не принял сообщение:', r.description);
  } catch (e) {
    console.error('[alerts]', e instanceof Error ? e.message : e);
  }
}

/** Пробное сообщение — проверить, что группа настроена (кнопка у администратора системы) */
export async function sendTestAlert(): Promise<{ ok: boolean; error?: string }> {
  if (!alertsEnabled()) return { ok: false, error: 'Не задана переменная ALERT_TELEGRAM_CHAT_ID' };
  const r = await tg('sendMessage', { chat_id: config.alertChatId, text: `✅ Проверка: сюда будут приходить сообщения о сбоях Tillo.\n${stamp()}` });
  return r.ok ? { ok: true } : { ok: false, error: r.description ?? 'Telegram не ответил' };
}

/** Для тестов: забыть, что уже отправлялось */
export function resetAlerts(): void {
  seen.clear();
  hourStart = 0;
  sentThisHour = 0;
  droppedThisHour = 0;
}
