import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { withBusinessContext } from '../db/pool.js';
import { HttpError } from './http-error.js';
import { idempotent } from './idempotency.js';

export { HttpError };

/**
 * Обработчик маршрута. Для вошедшего пользователя все запросы к базе идут в контексте его клуба:
 * база (RLS) отдаёт и меняет только строки этого клуба. Повтор того же изменяющего запроса (тот же ключ
 * Idempotency-Key) получает сохранённый ответ, а операция второй раз не проводится.
 */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    const run = () => fn(req, res, next);
    const user = req.user;
    // Вошедший сотрудник: изменяющий запрос с ключом повтора второй раз не проводится (middleware/idempotency.ts)
    (user ? withBusinessContext(user.businessId, () => idempotent(req, res, run), user.id) : run()).catch(next);
  };
}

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

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: 'Not found' });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code, field: err.field });
    return;
  }
  const pgCode = (err as { code?: string }).code;
  if (pgCode === '23505') {
    res.status(409).json({ error: 'Запись уже существует или точка занята', code: 'CONFLICT' });
    return;
  }
  // Запрет из триггеров базы (журнал долгов, неудаляемые клиенты) — понятное сообщение пользователю
  if (pgCode === 'P0001') {
    res.status(400).json({ error: (err as Error).message, code: 'FORBIDDEN_CHANGE' });
    return;
  }
  // Неверная дата или число в параметрах запроса — ошибка запроса, а не сервера
  if (pgCode === '22007' || pgCode === '22008' || pgCode === '22P02' || pgCode === '22003' || pgCode === '22021' || pgCode === '2201W' || pgCode === '2201X') {
    res.status(400).json({ error: 'Неверный формат данных в запросе', code: 'VALIDATION' });
    return;
  }
  if ((err as { type?: string }).type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Неверный JSON' });
    return;
  }
  if ((err as { type?: string }).type === 'entity.too.large') {
    res.status(413).json({ error: 'Слишком большой запрос' });
    return;
  }
  const requestId = req.reqId;
  console.error(`Unhandled error${requestId ? ` [${requestId}]` : ''}:`, err);
  // Модуль сообщений грузится лениво: он тянет Telegram, а маршруты Telegram сами импортируют этот файл
  const ctx = { method: req.method, path: req.originalUrl.split('?')[0], businessId: req.user?.businessId, userId: req.user?.id, requestId };
  void import('../core/alerts/index.js').then((a) => a.reportFailure('ошибка запроса', err, ctx));
  // Номер запроса в ответе: по нему ошибка находится в журнале сервера
  res.status(500).json({ error: 'Внутренняя ошибка сервера', requestId });
}
