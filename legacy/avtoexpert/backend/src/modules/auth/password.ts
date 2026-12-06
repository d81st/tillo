/**
 * Пароли сотрудников: временный пароль от администратора и правила нового.
 *
 * Временный пароль администратор видит один раз и передаёт сотруднику;
 * при первом входе сотрудник обязан заменить его своим (`must_change_password`).
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const BCRYPT_COST = 10;

/** Без похожих символов (0/o, 1/l/i), чтобы пароль легко продиктовать. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';
const ALPHABET = LETTERS + DIGITS;
const GROUPS = 3;
const GROUP_LENGTH = 4;

/** bcrypt учитывает только первые 72 байта пароля. */
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_MIN_LENGTH = 8;

/** Например `k7mx-4pra-n2wd`: 12 случайных символов (~59 бит), есть буква и цифра. */
export function generateTemporaryPassword(): string {
  for (;;) {
    const chars = Array.from(
      { length: GROUPS * GROUP_LENGTH },
      () => ALPHABET[crypto.randomInt(ALPHABET.length)],
    ).join('');
    if (/[a-z]/.test(chars) && /\d/.test(chars)) {
      const groups: string[] = [];
      for (let i = 0; i < chars.length; i += GROUP_LENGTH) {
        groups.push(chars.slice(i, i + GROUP_LENGTH));
      }
      return groups.join('-');
    }
  }
}

/**
 * Почему новый пароль не подходит (текст для пользователя), или `null`.
 * Совпадение со старым паролем проверяется отдельно (нужен его хеш).
 */
export function newPasswordProblem(
  password: string,
  login: string,
): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Пароль должен быть не короче ${PASSWORD_MIN_LENGTH} символов`;
  }
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return 'Пароль слишком длинный';
  }
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) {
    return 'В пароле должны быть и буквы, и цифры';
  }
  if (password.trim() !== password) {
    return 'Пароль не должен начинаться или заканчиваться пробелом';
  }
  if (password.toLowerCase().includes(login.toLowerCase())) {
    return 'Пароль не должен содержать логин';
  }
  return null;
}

export const hashPassword = (password: string) =>
  bcrypt.hash(password, BCRYPT_COST);

export const verifyPassword = (password: string, hash: string) =>
  bcrypt.compare(password, hash);
