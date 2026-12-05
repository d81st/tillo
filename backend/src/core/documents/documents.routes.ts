import express, { Router } from 'express';
import { asyncHandler } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { cleanName } from '../files/files.detect.js';
import { DOCX_MIME, MAX_TEMPLATE_BYTES } from './documents.docx.js';
import { listTemplates, readTemplate, renderSample, resetTemplate, saveTemplate } from './documents.service.js';

/**
 * Шаблоны документов бизнеса: смотрит, загружает и возвращает стандартный владелец и администратор (settings.manage).
 * Сборку настоящих документов вызывают отрасли (`renderDocument`) со своими правами. Тело загрузки — сам файл .docx.
 */
export const documentsRouter = Router();
documentsRouter.use(authRequired);

const sendDocx = (res: express.Response, bytes: Buffer, name: string) => {
  res.set({
    'Content-Type': DOCX_MIME,
    'Content-Length': String(bytes.length),
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(bytes);
};

documentsRouter.get('/', requirePerm('settings.manage'), asyncHandler(async (req, res) => res.json(await listTemplates(req.user!))));
documentsRouter.put(
  '/:kind/template',
  requirePerm('settings.manage'),
  express.raw({ type: () => true, limit: MAX_TEMPLATE_BYTES + 1024 }),
  asyncHandler(async (req, res) => {
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const raw = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : undefined;
    res.json(await saveTemplate(String(req.params.kind), cleanName(raw, 'шаблон.docx'), bytes, req.user!));
  }),
);
documentsRouter.delete('/:kind/template', requirePerm('settings.manage'), asyncHandler(async (req, res) => res.json(await resetTemplate(String(req.params.kind), req.user!))));
documentsRouter.get(
  '/:kind/template',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    const t = await readTemplate(String(req.params.kind), req.user!);
    sendDocx(res, t.bytes, t.name);
  }),
);
documentsRouter.get(
  '/:kind/sample',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => sendDocx(res, await renderSample(String(req.params.kind), req.user!), 'пример.docx')),
);
