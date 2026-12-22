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

const said = new Map<string, number>();

/**
 * Работа, которую некому переделать: сообщение от компьютера, дело раз в секунду. Сбой (полный диск, занятый файл базы) —
 * в журнал, а касса и остальные компьютеры работают дальше. Одинаковое — в журнал не чаще раза в минуту
 */
export function guard(what: string, fn: () => void): boolean {
  try {
    fn();
    return true;
  } catch (err) {
    const key = `${what}: ${err instanceof Error ? err.message : String(err)}`;
    const now = Date.now();
    if (now - (said.get(key) ?? 0) > 60_000) {
      if (said.size > 100) said.clear();
      said.set(key, now);
      console.error(`[${what}]`, err);
    }
    return false;
  }
}
