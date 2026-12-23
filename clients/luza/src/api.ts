import type { Fn, In, Out } from '../server/tillo';

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function ask<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init).catch(() => {
    throw new ApiError('NO_LINK', 'Нет интернета. Проверьте связь и попробуйте ещё раз');
  });
  const data = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
  if (!res.ok) throw new ApiError(data.code ?? 'ERROR', data.error ?? 'Что-то сломалось. Попробуйте ещё раз');
  return data as T;
}

export const get = <T>(path: string) => ask<T>(path);
/** once — ключ действия: повтор с ним не проведёт оплату или бронь второй раз */
export const post = <T>(path: string, body: unknown, once: string = crypto.randomUUID()) =>
  ask<T>(path, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': once }, body: JSON.stringify(body) });

/** Действие кассира в Tillo */
export const act = <P extends Fn>(fn: P, input: In<P>, once?: string) => post<Out<P>>(`/do${fn}`, input, once);
export type StaffState = { stations: Out<'/club/stations/list'>; shift: Out<'/shifts/current'>['shift']; bookings: Out<'/club/bookings/day'>['rows']; products: Out<'/products/list'> };

export const sum = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} сум`;
export const time = (iso: string | number) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tashkent' });
export const phone = (p: string) => p.replace(/^(\+998)(\d\d)(\d{3})(\d\d)(\d\d)$/, '$1 $2 $3 $4 $5');
export function plural(n: number, one: string, few: string, many: string) {
  const d = n % 10;
  const h = n % 100;
  return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
}
