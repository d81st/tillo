export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Машинный код ошибки (например NO_SHIFT) — фронт показывает нужное действие */
    public code?: string,
    /** Поле формы, к которому относится ошибка — фронт покажет её под полем */
    public field?: string,
  ) {
    super(message);
  }
}
