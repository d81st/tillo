import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Секреты в базе кассы закрываются ключом из отдельного файла рядом с базой (`kassa.secret`, права только владельцу).
 * Копия базы (копия на второй диск, флешку, облачную папку) без этого файла бесполезна: ключ кассы для сайта в ней не прочитать.
 * Шифр — AES-256-GCM; запись `sealed:v1:<iv>:<тег>:<данные>`; подмена или чужой ключ — запись не открывается.
 */
export interface Sealer {
  seal(plain: string): string;
  /** null — не открылось (другой ключ, порча); строка без метки — старая запись, возвращается как есть */
  open(stored: string): string | null;
}

export const SEALED_PREFIX = 'sealed:v1:';

export const isSealed = (v: string) => v.startsWith(SEALED_PREFIX);

export function fileSealer(path: string): Sealer {
  let key: Buffer | null = null;
  if (existsSync(path)) {
    const raw = Buffer.from(readFileSync(path, 'utf8').trim(), 'base64');
    if (raw.length === 32) key = raw;
  }
  if (!key) {
    key = randomBytes(32);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, key.toString('base64'), { mode: 0o600 });
  }
  const k = key;
  return {
    seal(plain) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', k, iv);
      const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return `${SEALED_PREFIX}${iv.toString('base64url')}:${c.getAuthTag().toString('base64url')}:${data.toString('base64url')}`;
    },
    open(stored) {
      if (!isSealed(stored)) return stored;
      try {
        const [iv, tag, data] = stored.slice(SEALED_PREFIX.length).split(':');
        const d = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64url'));
        d.setAuthTag(Buffer.from(tag, 'base64url'));
        return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}
