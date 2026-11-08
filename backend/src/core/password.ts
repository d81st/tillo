import bcrypt from 'bcryptjs';

/**
 * Проверка пароля за одинаковое время: если логина нет, всё равно считаем bcrypt по пустышке.
 * Иначе по скорости ответа можно узнать, какие логины существуют.
 */
const DUMMY_HASH = bcrypt.hashSync('tillo-timing-dummy', 10);

export async function passwordMatches(hash: string | null | undefined, password: string): Promise<boolean> {
  const ok = await bcrypt.compare(password, hash || DUMMY_HASH);
  return ok && !!hash;
}
