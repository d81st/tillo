import { ZodError } from 'zod';
import { HttpError } from './http-error.js';

export { HttpError };

/** Разбор тела запроса по zod-схеме с понятной ошибкой под конкретным полем */
export function parseBody<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: ZodError } }, body: unknown, fallback = 'Неверные данные'): T {
  const r = schema.safeParse(body);
  if (!r.success) {
    const issue = r.error.issues[0];
    const field = issue?.path?.length ? String(issue.path[0]) : undefined;
    // Свои сообщения схем — по-русски; стандартные тексты zod (английские, меняются от версии к версии) заменяем понятным
    const msg = issue && /[а-яё]/i.test(issue.message) ? issue.message : fallback;
    throw new HttpError(400, msg, 'VALIDATION', field);
  }
  return r.data;
}

export function parseId(v: unknown): number {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Неверный id');
  return id;
}

/** Ответ на ошибку: общий для родных маршрутов (http/native.ts) и остальных запросов (http/fallback.ts) — одинаковые коды и тексты */
export interface ErrorContext {
  method: string;
  /** Путь без строки запроса: в ней могут быть телефоны и имена */
  path: string;
  businessId?: number | null;
  userId?: number | null;
  requestId?: string;
}

export function errorResponse(err: unknown, ctx: ErrorContext): { status: number; body: Record<string, unknown> } {
  if (err instanceof HttpError) return { status: err.status, body: { error: err.message, code: err.code, field: err.field } };
  const pgCode = (err as { code?: string }).code;
  if (pgCode === '23505') return { status: 409, body: { error: 'Запись уже существует или точка занята', code: 'CONFLICT' } };
  if (pgCode === '40P01' || pgCode === '40001') return { status: 409, body: { error: 'Кто-то прямо сейчас меняет то же самое — нажмите ещё раз', code: 'BUSY' } };
  // Запрет из триггеров базы (журнал долгов, неудаляемые клиенты) — понятное сообщение пользователю
  if (pgCode === 'P0001') return { status: 400, body: { error: (err as Error).message, code: 'FORBIDDEN_CHANGE' } };
  // Неверная дата или число в параметрах запроса — ошибка запроса, а не сервера
  if (pgCode === '22007' || pgCode === '22008' || pgCode === '22P02' || pgCode === '22003' || pgCode === '22021' || pgCode === '2201W' || pgCode === '2201X') {
    return { status: 400, body: { error: 'Неверный формат данных в запросе', code: 'VALIDATION' } };
  }
  const type = (err as { type?: string }).type;
  if (type === 'entity.parse.failed') return { status: 400, body: { error: 'Неверный JSON' } };
  if (type === 'entity.too.large') return { status: 413, body: { error: 'Слишком большой запрос' } };
  console.error(`Unhandled error${ctx.requestId ? ` [${ctx.requestId}]` : ''}:`, err);
  // Модуль сообщений грузится лениво: он тянет Telegram, а маршруты Telegram сами импортируют этот файл
  void import('../core/alerts/index.js').then((a) => a.reportFailure('ошибка запроса', err, ctx));
  // Номер запроса в ответе: по нему ошибка находится в журнале сервера
  return { status: 500, body: { error: 'Внутренняя ошибка сервера', requestId: ctx.requestId } };
}
