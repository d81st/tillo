/**
 * Проверки полей форм — те же правила, что на сервере, но сообщение видно сразу у поля.
 * Каждая функция возвращает текст ошибки или false, если всё верно.
 */
import { phoneIsValid } from './format';

/** Число из текста поля: целое или null, если поле пустое или там не число */
export function intOf(text: string | number | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const t = String(text).trim();
  if (!t || !/^-?\d+$/.test(t)) return null;
  return Number(t);
}

export function required(value: string | null | undefined, msg = 'Обязательное поле'): string | false {
  return !(value ?? '').trim() && msg;
}

/** Целое число в диапазоне; пустое поле — ошибка, если поле обязательное */
export function intRange(
  text: string | number | null | undefined,
  min: number,
  max: number,
  msg: string,
  opts: { optional?: boolean } = {},
): string | false {
  if ((text === null || text === undefined || String(text).trim() === '') && opts.optional) return false;
  const n = intOf(text);
  return (n === null || n < min || n > max) && msg;
}

/** Сумма в сумах: обязательная и больше нуля (или от min) */
export function money(value: number | null | undefined, msg = 'Укажите сумму', min = 1): string | false {
  return (value === null || value === undefined || value < min) && msg;
}

export function phone(masked: string): string | false {
  return !phoneIsValid(masked) && 'Телефон — в формате +998 XX XXX XX XX';
}

export const LOGIN_RE = /^[a-zA-Z0-9_.-]+$/;

export function login(value: string): string | false {
  const v = value.trim();
  if (v.length < 3) return 'Логин — минимум 3 символа';
  if (v.length > 30) return 'Логин — не длиннее 30 символов';
  return !LOGIN_RE.test(v) && 'Логин — только латиница, цифры и _ . -';
}

export function password(value: string, msg = 'Пароль — минимум 8 символов'): string | false {
  return value.length < 8 && msg;
}

/** Время ЧЧ:ММ */
export function time(value: string, msg = 'Укажите время'): string | false {
  return !/^([01]\d|2[0-3]):[0-5]\d$/.test(value) && msg;
}

/** Период «с — по»: обе даты, «с» не позже «по», не длиннее года (как на сервере) */
export function period(from: string, to: string): string | false {
  if (!from || !to) return 'Укажите обе даты';
  if (from > to) return 'Дата «с» позже даты «по»';
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  return days > 366 && 'Период — не длиннее года';
}
