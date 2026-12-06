/**
 * Отпечаток содержимого заключения: всё, что попадает в документ (поля,
 * работы, запчасти, материалы, фото с подписями и порядком). При скачивании
 * .docx отпечаток запоминается (`issued_hash`); если потом данные изменились,
 * заключение помечается «Изменено после скачивания».
 */
import { createHash } from 'node:crypto';

/** Служебные поля заключения, которые не влияют на документ. */
const REPORT_SERVICE_KEYS = new Set([
  'id',
  'creatorId',
  'status',
  'currentStep',
  'grandTotal',
  'version',
  'updatedAt',
  'createdAt',
  'contentHash',
  'contentChangedAt',
  'issuedHash',
  'issuedAt',
]);
/** Строки работ пересоздаются при сохранении: id у них каждый раз новый. */
const ROW_SERVICE_KEYS = new Set(['id', 'reportId', 'createdAt', 'updatedAt']);

/** JSON с ключами по алфавиту: одинаковые данные дают одинаковую строку. */
function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

const strip = (row: object, skip: Set<string>) =>
  Object.fromEntries(Object.entries(row).filter(([k]) => !skip.has(k)));

/** Строки без служебных полей, в постоянном порядке (порядок в базе не задан). */
const rows = (list: readonly object[]) =>
  list.map((r) => JSON.stringify(canonical(strip(r, ROW_SERVICE_KEYS)))).sort();

export interface ContentParts {
  report: object;
  collections: {
    repairWorksList: readonly object[];
    paintWorksList: readonly object[];
    sparePartsList: readonly object[];
    materialsList: readonly object[];
  };
  photos: readonly { id: string; caption: string | null; position: number }[];
  /** ФИО эксперта — тоже в документе. Без него — отпечаток прежней формулы. */
  expertName?: string | null;
}

export function contentHash({
  report,
  collections,
  photos,
  expertName,
}: ContentParts) {
  const content = {
    ...(expertName === undefined ? {} : { expert: expertName ?? '' }),
    report: canonical(strip(report, REPORT_SERVICE_KEYS)),
    repair: rows(collections.repairWorksList),
    paint: rows(collections.paintWorksList),
    parts: rows(collections.sparePartsList),
    materials: rows(collections.materialsList),
    photos: [...photos]
      .sort((a, b) => a.position - b.position)
      .map((p) => [p.id, p.caption ?? '']),
  };
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

/** Документ скачан, а данные с тех пор изменились. */
export const editedAfterIssue = (r: {
  issuedHash: string | null;
  contentHash: string | null;
}) =>
  r.issuedHash !== null &&
  r.contentHash !== null &&
  r.issuedHash !== r.contentHash;
