/**
 * Даты ответа → строки ISO. Адрес отдавал JSON, и экран получал дату строкой; серверная функция передаёт Date как есть.
 * Чтобы экран видел то же, что раньше, ответ функции из старых сервисов проходит через isoDates — и тип тоже меняется:
 * экран получает `string` там, где у сервиса `Date`.
 */
export type IsoDates<T> = T extends Date
  ? string
  : T extends readonly (infer U)[]
    ? IsoDates<U>[]
    : T extends object
      ? { [K in keyof T]: IsoDates<T[K]> }
      : T;

export function isoDates<T>(value: T): IsoDates<T> {
  return convert(value) as IsoDates<T>;
}

function convert(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(convert);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = convert(x);
    return out;
  }
  return v;
}
