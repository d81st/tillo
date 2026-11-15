/** Ошибка зала с машинным кодом: по нему касса решает, что показать и каким ответом ответить */
export class HallError extends Error {
  constructor(
    /** Машинный код: NO_SHIFT, PC_BUSY, NO_BALANCE… */
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
