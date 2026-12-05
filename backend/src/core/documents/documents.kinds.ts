import { HttpError } from '../../middleware/errors.js';
import type { DocumentKind } from './documents.types.js';

const all = new Map<string, DocumentKind>();

/** Подключить вид документа (отрасль — в src/modules.ts) */
export function registerDocumentKind(k: DocumentKind): void {
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(k.key)) throw new Error(`Недопустимый вид документа: ${k.key}`);
  if (all.has(k.key)) throw new Error(`Вид документа «${k.key}» уже подключён`);
  all.set(k.key, k);
}

export function getKind(key: string): DocumentKind {
  const k = all.get(key);
  if (!k) throw new HttpError(404, 'Такого документа нет');
  return k;
}

export const listKinds = (): DocumentKind[] => [...all.values()];
