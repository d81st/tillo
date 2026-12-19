import { ORPCError } from '@orpc/client';

/**
 * Ошибка в том виде, в каком её ждёт экран: код ответа HTTP и тело `{ error, ... }` (текст и, например, поле и код).
 * Серверные функции отдают её внутри ошибки oRPC (`data`), клиент разворачивает обратно — для экрана вызов
 * серверной функции падает так же, как обычный запрос к адресу API.
 */
export interface Failure {
  status: number;
  body: { error: string; [key: string]: unknown };
}

/** Ошибка oRPC с телом Failure; код oRPC — по коду ответа (BAD_REQUEST, FORBIDDEN, …), чтобы его понимали и чужие клиенты */
export function toRpcError(failure: Failure): ORPCError<string, Failure['body']> {
  const status = failure.status >= 400 && failure.status <= 599 ? failure.status : 500;
  return new ORPCError(CODES[status] ?? (status < 500 ? 'BAD_REQUEST' : 'INTERNAL_SERVER_ERROR'), {
    status,
    message: failure.body.error,
    data: failure.body,
  });
}

/**
 * Обратно: любая ошибка вызова → Failure. Ошибка oRPC со своим телом — как есть; ошибка oRPC без тела
 * (не найдена функция, неверный запрос) — её код и текст; всё остальное (обрыв связи) — null: решает вызывающий.
 */
export function fromRpcError(err: unknown): Failure | null {
  if (!(err instanceof ORPCError)) return null;
  const data = (err as ORPCError<string, unknown>).data;
  const body = isBody(data) ? data : { error: err.message, code: err.code };
  return { status: err.status, body };
}

function isBody(v: unknown): v is Failure['body'] {
  return typeof v === 'object' && v !== null && typeof (v as { error?: unknown }).error === 'string';
}

const CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_SUPPORTED',
  406: 'NOT_ACCEPTABLE',
  408: 'TIMEOUT',
  409: 'CONFLICT',
  412: 'PRECONDITION_FAILED',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE_CONTENT',
  429: 'TOO_MANY_REQUESTS',
  499: 'CLIENT_CLOSED_REQUEST',
  500: 'INTERNAL_SERVER_ERROR',
  501: 'NOT_IMPLEMENTED',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT',
};
