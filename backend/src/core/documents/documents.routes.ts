import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendBytes, type NativeRoutes } from '../../http/native.js';
import { cleanName } from '../files/files.detect.js';
import { DOCX_MIME, MAX_TEMPLATE_BYTES } from './documents.docx.js';
import { listTemplates, readTemplate, renderSample, resetTemplate, saveTemplate } from './documents.service.js';

const kind = (req: FastifyRequest) => String((req.params as Record<string, string>).kind);

const sendDocx = (reply: FastifyReply, bytes: Buffer, name: string) =>
  sendBytes(reply, bytes, {
    'Content-Type': DOCX_MIME,
    'Content-Length': String(bytes.length),
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });

/**
 * Шаблоны документов бизнеса: смотрит, загружает и возвращает стандартный владелец и администратор (settings.manage).
 * Сборку настоящих документов вызывают отрасли (`renderDocument`) со своими правами. Тело загрузки — сам файл .docx.
 * Родные маршруты Fastify.
 */
export const documentsRoutes: NativeRoutes = (r) => {
  const manage = { perms: ['settings.manage' as const] };
  r.get('/', manage, async (req) => listTemplates(req.user!));
  r.put('/:kind/template', { ...manage, raw: { type: '*', limit: MAX_TEMPLATE_BYTES + 1024 } }, async (req) => {
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const raw = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : undefined;
    return saveTemplate(kind(req), cleanName(raw, 'шаблон.docx'), bytes, req.user!);
  });
  r.delete('/:kind/template', manage, async (req) => resetTemplate(kind(req), req.user!));
  r.get('/:kind/template', manage, async (req, reply) => {
    const t = await readTemplate(kind(req), req.user!);
    return sendDocx(reply, t.bytes, t.name);
  });
  r.get('/:kind/sample', manage, async (req, reply) => sendDocx(reply, await renderSample(kind(req), req.user!), 'пример.docx'));
};
