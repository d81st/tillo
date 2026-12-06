export const PASSWORD_MIN_LENGTH = 8;

/** Те же правила, что на сервере (`backend/src/modules/auth/password.ts`), кроме длины в байтах. */
export function newPasswordProblem(password: string, login?: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Пароль должен быть не короче ${PASSWORD_MIN_LENGTH} символов`;
  }
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) {
    return 'В пароле должны быть и буквы, и цифры';
  }
  if (password.trim() !== password) {
    return 'Пароль не должен начинаться или заканчиваться пробелом';
  }
  if (login && password.toLowerCase().includes(login.toLowerCase())) {
    return 'Пароль не должен содержать логин';
  }
  return null;
}
