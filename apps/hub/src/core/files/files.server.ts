import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { captionSchema, refQuery, reorderSchema, uploadQuery } from './files.schema.js';
import { deleteFile, filesStatus, listFiles, readFile, reorderFiles, setCaption, uploadFile } from './files.service.js';
import { MAX_FILE_BYTES } from './files.types.js';

const id = z.object({ id: z.number().int().positive() });
const files = fn.meta({ live: ['files'] });

/**
 * Вложения (rpc.files.*). Кто что может с файлом, решает отрасль-владелец дела (`registerFileOwner`); здесь — приём
 * байтов, проверка содержимого и выдача. Размер и тип файла проверяет сервис (по байтам, своими словами).
 */
export const filesFns = {
  status: files.route({ method: 'GET' }).handler(() => filesStatus()),
  list: files
    .route({ method: 'GET' })
    .input(refQuery)
    .handler(({ input, context }) => listFiles(input.refType, input.refId, context.user)),
  /** Файл во входе (multipart): фото уменьшает экран перед отправкой; запрос — до 8 МБ и немного на обёртку */
  upload: files
    .meta({ fileLimit: MAX_FILE_BYTES + 64 * 1024 })
    .input(uploadQuery.extend({ file: z.file() }))
    .handler(async ({ input, context }) =>
      uploadFile(
        { refType: input.refType, refId: input.refId, caption: input.caption, name: input.file.name, bytes: Buffer.from(await input.file.arrayBuffer()) },
        context.user,
      ),
    ),
  reorder: files.input(reorderSchema).handler(({ input, context }) => reorderFiles(input, context.user)),
  /** Сам файл — в ответе. Содержимое определено по байтам; браузеру запрещаем угадывать тип и исполнять что-либо из файла */
  get: files
    .route({ method: 'GET' })
    .input(id)
    .handler(async ({ input, context }) => {
      const f = await readFile(input.id, context.user);
      context.reply.header('Cache-Control', 'private, max-age=300');
      context.reply.header('X-Content-Type-Options', 'nosniff');
      context.reply.header('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
      return new File([new Uint8Array(f.bytes)], f.name, { type: f.mime });
    }),
  setCaption: files.input(captionSchema.extend({ id: z.number().int().positive() })).handler(({ input: { id: fileId, ...d }, context }) => setCaption(fileId, d, context.user)),
  remove: files.input(id).handler(async ({ input, context }) => {
    await deleteFile(input.id, context.user);
    return { ok: true as const };
  }),
};
