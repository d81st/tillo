import type { FastifyRequest } from 'fastify';
import { sendBytes, type NativeRoutes } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { captionSchema, refQuery, reorderSchema, uploadQuery } from './files.schema.js';
import { deleteFile, filesStatus, listFiles, readFile, reorderFiles, setCaption, uploadFile } from './files.service.js';
import { MAX_FILE_BYTES } from './files.types.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/**
 * Вложения. Кто что может с файлом, решает отрасль-владелец дела (`registerFileOwner`); здесь — приём байтов,
 * проверка содержимого и выдача. Тело загрузки — сам файл (фото уменьшает экран перед отправкой). Родные маршруты Fastify.
 */
export const filesRoutes: NativeRoutes = (r) => {
  r.get('/status', {}, async () => filesStatus());
  r.get('/', {}, async (req) => {
    const q = parseBody(refQuery, req.query);
    return listFiles(q.refType, q.refId, req.user!);
  });
  r.post('/', { raw: { type: '*', limit: MAX_FILE_BYTES + 1024 } }, async (req, reply) => {
    const q = parseBody(uploadQuery, req.query);
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const name = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : undefined;
    const out = await uploadFile({ refType: q.refType, refId: q.refId, caption: q.caption, name, bytes }, req.user!);
    reply.code(201);
    return out;
  });
  r.post('/reorder', {}, async (req) => reorderFiles(parseBody(reorderSchema, req.body), req.user!));
  r.get('/:id(^\\d+$)', {}, async (req, reply) => {
    const f = await readFile(p(req), req.user!);
    // Содержимое определено по байтам; браузеру запрещаем угадывать тип и исполнять что-либо из файла
    return sendBytes(reply, f.bytes, {
      'Content-Type': f.mime,
      'Content-Length': String(f.bytes.length),
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
    });
  });
  r.patch('/:id(^\\d+$)', {}, async (req) => setCaption(p(req), parseBody(captionSchema, req.body), req.user!));
  r.delete('/:id(^\\d+$)', {}, async (req) => {
    await deleteFile(p(req), req.user!);
    return { ok: true };
  });
};
