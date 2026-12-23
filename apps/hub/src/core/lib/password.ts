import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { withoutConnection } from '../../db/pool.js';

/**
 * Пароли (учебник, глава 32). Новые — scrypt из Node: считается в пуле потоков, а не на основном потоке, и сервер,
 * пока проверяет пароль, отвечает остальным. bcryptjs считал на основном потоке — каждый вход останавливал все
 * запросы на ~80 мс процессора (на бесплатном Render с его 0,15 процессора — на полсекунды).
 * Параметры: N = 2^15, r = 8, p = 1 — 32 МБ памяти и ~85 мс процессора на проверку, как у bcrypt с ценой 10,
 * но подбор на видеокартах дороже. Параметры записаны в самом хеше: их можно поднять, старые хеши читаются.
 * Старые хеши bcrypt ($2a$, $2b$) проверяются как раньше и при успешном входе пересчитываются (needsRehash).
 */
const N = 2 ** 15;
const R = 8;
const P = 1;
const KEY_LEN = 32;
const MAXMEM = 64 * 1024 * 1024;

/**
 * Очередь подсчётов: по одному. Смена входит разом — иначе четыре потока считают хеши и отбирают процессор у касс, а общее время входов
 * от этого не меньше. База в это время не занята (withoutConnection).
 */
let queue: Promise<unknown> = Promise.resolve();

function derive(password: string, salt: Buffer, n: number, r: number, p: number, len: number): Promise<Buffer> {
  const count = () =>
    new Promise<Buffer>((resolve, reject) =>
      scrypt(password.normalize('NFKC'), salt, len, { N: n, r, p, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key))),
    );
  return withoutConnection(() => {
    const mine = queue.then(count);
    queue = mine.catch(() => undefined);
    return mine;
  });
}

/** Хеш нового пароля: scrypt$<log2 N>$<r>$<p>$<соль>$<ключ> */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P, KEY_LEN);
  return `scrypt$${Math.log2(N)}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

/** Пустышка для несуществующего логина: та же работа, ответ всегда «нет» */
const DUMMY = `scrypt$${Math.log2(N)}$${R}$${P}$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(KEY_LEN).toString('base64')}`;

async function verify(hash: string, password: string): Promise<boolean> {
  if (hash.startsWith('$2')) return bcrypt.compare(password, hash);
  const [kind, logN, r, p, salt, key] = hash.split('$');
  if (kind !== 'scrypt' || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const got = await derive(password, Buffer.from(salt, 'base64'), 2 ** Number(logN), Number(r), Number(p), expected.length);
  return timingSafeEqual(got, expected);
}

/**
 * Проверка пароля за одинаковое время: если логина нет, всё равно считаем хеш по пустышке.
 * Иначе по скорости ответа можно узнать, какие логины существуют.
 */
export async function passwordMatches(hash: string | null | undefined, password: string): Promise<boolean> {
  const ok = await verify(hash || DUMMY, password);
  return ok && !!hash;
}

/** Хеш старого вида или с прежними параметрами: после успешного входа его стоит пересчитать */
export function needsRehash(hash: string): boolean {
  return !hash.startsWith(`scrypt$${Math.log2(N)}$${R}$${P}$`);
}
