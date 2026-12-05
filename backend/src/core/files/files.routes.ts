import express, { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired } from '../../middleware/auth.js';
import { captionSchema, refQuery, reorderSchema, uploadQuery } from './files.schema.js';
import { deleteFile, filesStatus, listFiles, readFile, reorderFiles, setCaption, uploadFile } from './files.service.js';
import { MAX_FILE_BYTES } from './files.types.js';

/**
 * Вложения. Кто что может с файлом, решает отрасль-владелец дела (`registerFileOwner`); здесь — приём байтов,
 * проверка содержимого и выдача. Тело загрузки — сам файл (фото уменьшает экран перед отправкой).
 */
export const filesRouter = Router();
filesRouter.use(authRequired);

filesRouter.get('/status', (_req, res) => res.json(filesStatus()));
filesRouter.get('/', asyncHandler(async (req, res) => {
  const q = parseBody(refQuery, req.query);
  res.json(await listFiles(q.refType, q.refId, req.user!));
}));
filesRouter.post(
  '/',
  express.raw({ type: () => true, limit: MAX_FILE_BYTES + 1024 }),
  asyncHandler(async (req, res) => {
    const q = parseBody(uploadQuery, req.query);
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const name = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : undefined;
    res.status(201).json(await uploadFile({ refType: q.refType, refId: q.refId, caption: q.caption, name, bytes }, req.user!));
  }),
);
filesRouter.post('/reorder', asyncHandler(async (req, res) => res.json(await reorderFiles(parseBody(reorderSchema, req.body), req.user!))));
filesRouter.get('/:id(\\d+)', asyncHandler(async (req, res) => {
  const f = await readFile(parseId(req.params.id), req.user!);
  // Содержимое определено по байтам; браузеру запрещаем угадывать тип и исполнять что-либо из файла
  res.set({
    'Content-Type': f.mime,
    'Content-Length': String(f.bytes.length),
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    'Cache-Control': 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
  });
  res.end(f.bytes);
}));
filesRouter.patch('/:id(\\d+)', asyncHandler(async (req, res) => res.json(await setCaption(parseId(req.params.id), parseBody(captionSchema, req.body), req.user!))));
filesRouter.delete('/:id(\\d+)', asyncHandler(async (req, res) => {
  await deleteFile(parseId(req.params.id), req.user!);
  res.json({ ok: true });
}));
