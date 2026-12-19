import { HttpError } from '../../middleware/errors.js';
import type { FileOwner } from './files.types.js';

const owners = new Map<string, FileOwner>();

/** Подключить владельца вложений (отрасль — в src/modules.ts) */
export function registerFileOwner(o: FileOwner): void {
  if (!/^[a-z][a-z0-9_]{1,31}$/.test(o.refType)) throw new Error(`Недопустимый вид вложений: ${o.refType}`);
  if (owners.has(o.refType)) throw new Error(`Вид вложений «${o.refType}» уже подключён`);
  owners.set(o.refType, o);
}

export function getFileOwner(refType: string): FileOwner {
  const o = owners.get(refType);
  if (!o) throw new HttpError(400, 'К этому нельзя приложить файл', 'VALIDATION', 'refType');
  return o;
}
