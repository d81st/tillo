/**
 * Ошибка движка документов. Движок (разбор .docx, кэш) — чистый код без базы и без Express, поэтому свой тип ошибки;
 * в `HttpError` её превращает сервис (`asHttp`).
 */
export class DocError extends Error {
  constructor(
    message: string,
    public code: 'TEMPLATE_INVALID' | 'RATE_LIMIT',
  ) {
    super(message);
  }
}
