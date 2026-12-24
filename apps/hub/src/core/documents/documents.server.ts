import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { cleanName } from '../files/files.detect.js';
import { DOCX_MIME, MAX_TEMPLATE_BYTES } from './documents.limits.js';
import { listTemplates, readTemplate, renderSample, resetTemplate, saveTemplate } from './documents.service.js';

const kind = z.object({ kind: z.string().min(1).max(50) });
const manage = fn.meta({ perms: ['settings.manage'], live: ['documents'] });
const docx = (bytes: Buffer, name: string) => new File([new Uint8Array(bytes)], name, { type: DOCX_MIME });

/**
 * Шаблоны документов бизнеса (rpc.documents.*): смотрит, загружает и возвращает стандартный владелец и администратор.
 * Сборку настоящих документов вызывают отрасли (`renderDocument`) со своими правами.
 */
export const documentsFns = {
  list: manage.route({ method: 'GET' }).handler(({ context }) => listTemplates(context.user)),
  /** Свой шаблон .docx — файл во входе; размер и содержимое проверяет сервис */
  saveTemplate: manage
    .meta({ fileLimit: MAX_TEMPLATE_BYTES + 64 * 1024 })
    .input(kind.extend({ file: z.file() }))
    .handler(async ({ input, context }) =>
      saveTemplate(input.kind, cleanName(input.file.name, 'шаблон.docx'), Buffer.from(await input.file.arrayBuffer()), context.user),
    ),
  resetTemplate: manage.input(kind).handler(({ input, context }) => resetTemplate(input.kind, context.user)),
  /** Текущий шаблон и пример по нему — файл в ответе */
  template: manage
    .route({ method: 'GET' })
    .input(kind)
    .handler(async ({ input, context }) => {
      const t = await readTemplate(input.kind, context.user);
      context.reply.header('Cache-Control', 'private, no-store');
      return docx(t.bytes, t.name);
    }),
  sample: manage
    .route({ method: 'GET' })
    .input(kind)
    .handler(async ({ input, context }) => {
      context.reply.header('Cache-Control', 'private, no-store');
      return docx(await renderSample(input.kind, context.user), 'пример.docx');
    }),
};
