import { createHash } from 'node:crypto';

/** JSON с ключами по алфавиту: одинаковые данные дают одну строку, как бы ни шёл порядок полей */
function canonical(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}

/**
 * Отпечаток содержимого документа: всё, что попадает в печатную форму. Меняется, когда меняются данные, и не меняется
 * от порядка полей. По нему документ берут из памяти и узнают, что после выдачи его правили.
 */
export const contentHash = (data: unknown): string => createHash('sha256').update(JSON.stringify(canonical(data))).digest('hex');
