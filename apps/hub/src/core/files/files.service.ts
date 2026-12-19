import { createHash, randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { withTx, type Db } from '../lib/db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { MODULE_LABELS } from '../lib/modules.js';
import { cleanName, detectMime } from './files.detect.js';
import { getFileOwner } from './files.owners.js';
import { filesEnabled, getStore } from './files.store.js';
import { FILE_TYPES, MAX_FILE_BYTES, MIN_FILE_BYTES, type FileOwner, type FileView } from './files.types.js';
import type { captionSchema, reorderSchema } from './files.schema.js';
import { reportFailure } from '../alerts/index.js';

/** Вложения: фото и документы, привязанные к делу отрасли. Описание — в базе (с защитой по бизнесам), байты — на складе */

interface Row {
  id: number;
  ref_type: string;
  ref_id: number;
  name: string;
  mime: string;
  size: number;
  caption: string;
  position: number;
  storage_key: string;
  created_at: Date;
  created_by_name: string | null;
}

const SELECT = `SELECT f.id, f.ref_type, f.ref_id, f.name, f.mime, f.size, f.caption, f.position, f.storage_key, f.created_at,
                       COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by_name
                FROM files f LEFT JOIN users u ON u.id = f.created_by`;

const view = (r: Row): FileView => ({
  id: r.id,
  name: r.name,
  mime: r.mime,
  kind: FILE_TYPES[r.mime]?.kind ?? 'image',
  size: r.size,
  caption: r.caption,
  position: r.position,
  createdAt: r.created_at.toISOString(),
  createdBy: r.created_by_name,
});

/** Права на дело: модуль включён и отрасль разрешила доступ */
async function access(owner: FileOwner, user: AuthUser, refId: number, mode: 'read' | 'write'): Promise<void> {
  if (owner.module && !user.modules.includes(owner.module)) {
    throw new HttpError(403, `Модуль «${MODULE_LABELS[owner.module]}» выключен в настройках`, 'MODULE_OFF');
  }
  await owner.access(pool, user, refId, mode);
}

async function loadRow(id: number): Promise<Row> {
  const { rows } = await query<Row>(`${SELECT} WHERE f.id = $1 AND f.deleted_at IS NULL`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Файл не найден');
  return rows[0];
}

export const filesStatus = () => ({ enabled: filesEnabled(), maxBytes: MAX_FILE_BYTES });

export async function listFiles(refType: string, refId: number, user: AuthUser): Promise<FileView[]> {
  const owner = getFileOwner(refType);
  await access(owner, user, refId, 'read');
  const { rows } = await query<Row>(`${SELECT} WHERE f.ref_type = $1 AND f.ref_id = $2 AND f.deleted_at IS NULL ORDER BY f.position, f.id`, [refType, refId]);
  return rows.map(view);
}

export async function uploadFile(a: { refType: string; refId: number; name: string | undefined; caption: string; bytes: Buffer }, user: AuthUser): Promise<FileView> {
  const owner = getFileOwner(a.refType);
  await access(owner, user, a.refId, 'write');
  const store = getStore();
  if (a.bytes.length < MIN_FILE_BYTES) throw new HttpError(400, 'Файл пустой или повреждён', 'VALIDATION', 'file');
  if (a.bytes.length > MAX_FILE_BYTES) throw new HttpError(413, `Файл больше ${MAX_FILE_BYTES / 1024 / 1024} МБ`, 'FILE_TOO_BIG', 'file');
  // Тип — по содержимому: что написал браузер или какое расширение у имени, не проверяем и не доверяем
  const mime = detectMime(a.bytes);
  const type = mime ? FILE_TYPES[mime] : null;
  if (!mime || !type || !(owner.kinds ?? ['image', 'pdf']).includes(type.kind)) {
    throw new HttpError(400, 'Принимаются только фото (JPEG, PNG, WebP) и PDF', 'FILE_TYPE', 'file');
  }
  const sha = createHash('sha256').update(a.bytes).digest('hex');
  const name = cleanName(a.name, `файл.${type.ext}`);
  const key = `b${user.businessId}/${a.refType}/${a.refId}/${randomUUID()}.${type.ext}`;
  return withTx(async (db) => {
    // Один дело — один набор: одинаковый файл второй раз не принимаем, лимит на дело
    const [dup, count, pos] = await Promise.all([
      db.query<{ id: number }>('SELECT id FROM files WHERE ref_type = $1 AND ref_id = $2 AND sha256 = $3 AND deleted_at IS NULL', [a.refType, a.refId, sha]),
      db.query<{ n: number }>('SELECT count(*)::int AS n FROM files WHERE ref_type = $1 AND ref_id = $2 AND deleted_at IS NULL', [a.refType, a.refId]),
      db.query<{ next: number }>('SELECT COALESCE(MAX(position), 0) + 1 AS next FROM files WHERE ref_type = $1 AND ref_id = $2', [a.refType, a.refId]),
    ]);
    if (dup.rows[0]) throw new HttpError(409, 'Такой файл уже приложен', 'DUPLICATE_FILE', 'file');
    if (count.rows[0].n >= (owner.maxFiles ?? 100)) throw new HttpError(400, `Не больше ${owner.maxFiles ?? 100} файлов на дело`, 'FILES_LIMIT', 'file');
    await store.put(key, a.bytes, mime);
    const ins = await db.query<{ id: number }>(
      `INSERT INTO files (ref_type, ref_id, name, mime, size, sha256, storage_key, caption, position, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [a.refType, a.refId, name, mime, a.bytes.length, sha, key, a.caption, pos.rows[0].next, user.id],
    );
    await getFileOwner(a.refType).touch?.(db, a.refId);
    await audit(db, user.id, 'file.upload', 'file', ins.rows[0].id, null, { refType: a.refType, refId: a.refId, name, size: a.bytes.length });
    const { rows } = await db.query<Row>(`${SELECT} WHERE f.id = $1`, [ins.rows[0].id]);
    return view(rows[0]);
  });
}

/** Содержимое файла: сначала описание из базы (оно под защитой по бизнесам), потом права на дело, потом байты со склада */
export async function readFile(id: number, user: AuthUser): Promise<{ bytes: Buffer; mime: string; name: string }> {
  const row = await loadRow(id);
  await access(getFileOwner(row.ref_type), user, row.ref_id, 'read');
  try {
    return { bytes: await getStore().get(row.storage_key), mime: row.mime, name: row.name };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    // Описание есть, а байтов на складе нет или склад не ответил: не «внутренняя ошибка», а понятный отказ
    console.error(`Файл ${id}: склад не отдал ${row.storage_key}: ${e instanceof Error ? e.message : e}`);
    void reportFailure('хранилище файлов', e, { businessId: user.businessId, userId: user.id });
    throw new HttpError(502, 'Файл сейчас недоступен. Повторите позже', 'FILE_STORE');
  }
}

export async function setCaption(id: number, d: z.infer<typeof captionSchema>, user: AuthUser): Promise<FileView> {
  const row = await loadRow(id);
  await access(getFileOwner(row.ref_type), user, row.ref_id, 'write');
  await query('UPDATE files SET caption = $2 WHERE id = $1', [id, d.caption]);
  await getFileOwner(row.ref_type).touch?.(pool, row.ref_id);
  await audit(pool, user.id, 'file.caption', 'file', id, { caption: row.caption }, { caption: d.caption });
  return view({ ...row, caption: d.caption });
}

/** Порядок: список обязан содержать ровно те файлы, что приложены к делу (иначе кто-то загрузил или удалил параллельно) */
export async function reorderFiles(d: z.infer<typeof reorderSchema>, user: AuthUser): Promise<FileView[]> {
  const owner = getFileOwner(d.refType);
  await access(owner, user, d.refId, 'write');
  await withTx(async (db) => {
    const { rows } = await db.query<{ id: number }>('SELECT id FROM files WHERE ref_type = $1 AND ref_id = $2 AND deleted_at IS NULL FOR UPDATE', [d.refType, d.refId]);
    const have = rows.map((r) => r.id).sort((a, b) => a - b);
    const want = [...d.ids].sort((a, b) => a - b);
    if (have.length !== want.length || have.some((x, i) => x !== want[i])) throw new HttpError(409, 'Список файлов изменился — обновите страницу', 'FILES_CHANGED');
    for (const [i, fid] of d.ids.entries()) await db.query('UPDATE files SET position = $2 WHERE id = $1', [fid, i + 1]);
    await getFileOwner(d.refType).touch?.(db, d.refId);
    await audit(db, user.id, 'file.reorder', 'file', null, null, { refType: d.refType, refId: d.refId });
  });
  return listFiles(d.refType, d.refId, user);
}

/** Удаление — пометка: запись остаётся для разбора споров, файл по ссылке больше не отдаётся */
export async function deleteFile(id: number, user: AuthUser): Promise<void> {
  const row = await loadRow(id);
  await access(getFileOwner(row.ref_type), user, row.ref_id, 'write');
  await query('UPDATE files SET deleted_at = now(), deleted_by = $2 WHERE id = $1', [id, user.id]);
  await getFileOwner(row.ref_type).touch?.(pool, row.ref_id);
  await audit(pool, user.id, 'file.delete', 'file', id, { name: row.name, refType: row.ref_type, refId: row.ref_id });
}

/** Сколько файлов приложено (для отраслевых проверок «заполнено»); `images` — только фотографии, без PDF */
export async function countFiles(db: Db, refType: string, refId: number, images = false): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM files WHERE ref_type = $1 AND ref_id = $2 AND deleted_at IS NULL ${images ? "AND mime LIKE 'image/%'" : ''}`,
    [refType, refId],
  );
  return Number(rows[0].n);
}

/** Сколько фотографий приложено сразу к нескольким делам (один запрос на список); дел без фото в ответе нет */
export async function countImagesMany(db: Db, refType: string, refIds: number[]): Promise<Map<number, number>> {
  if (!refIds.length) return new Map();
  const { rows } = await db.query<{ ref_id: number; n: string }>(
    "SELECT ref_id, count(*) AS n FROM files WHERE ref_type = $1 AND ref_id = ANY($2::int[]) AND deleted_at IS NULL AND mime LIKE 'image/%' GROUP BY ref_id",
    [refType, refIds],
  );
  return new Map(rows.map((r) => [r.ref_id, Number(r.n)]));
}

/** Фото, которые можно вставить в Word-документ (JPEG и PNG), в порядке показа. Права на дело проверяет вызывающий */
export interface EmbeddableImage {
  id: number;
  caption: string;
  sha256: string;
  storageKey: string;
}
export async function listEmbeddable(db: Db, refType: string, refId: number, limit: number): Promise<EmbeddableImage[]> {
  const { rows } = await db.query<{ id: number; caption: string; sha256: string; storage_key: string }>(
    `SELECT id, caption, sha256, storage_key FROM files
     WHERE ref_type = $1 AND ref_id = $2 AND deleted_at IS NULL AND mime IN ('image/jpeg', 'image/png') ORDER BY position, id LIMIT $3`,
    [refType, refId, limit],
  );
  return rows.map((r) => ({ id: r.id, caption: r.caption, sha256: r.sha256, storageKey: r.storage_key }));
}

/** Байты файла со склада; null — файл недоступен (документ соберётся без него, а не упадёт) */
export async function readStoredBytes(storageKey: string): Promise<Buffer | null> {
  try {
    return await getStore().get(storageKey);
  } catch (e) {
    console.error(`Склад не отдал ${storageKey}: ${e instanceof Error ? e.message : e}`);
    void reportFailure('хранилище файлов', e);
    return null;
  }
}
