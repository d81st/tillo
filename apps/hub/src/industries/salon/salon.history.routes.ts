import type { FastifyRequest } from 'fastify';
import type { NativeRouter } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { colorNoteSchema } from './salon.history.schema.js';
import { addColorNote, addPhoto, clientHistory, hidePhoto, photoBytes } from './salon.history.service.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** Краска и фото клиента. Смотрят все в салоне, пишет тот, кто ведёт визит. */
export function historyRoutes(r: NativeRouter) {
  const write = { perms: ['visits.manage' as const, 'visits.own' as const, 'visits.pay' as const] };
  r.get('/customers/:id(^\\d+$)/history', {}, async (req) => clientHistory(p(req), req.user!));
  r.post('/customers/:id(^\\d+$)/colors', write, async (req, reply) => {
    const id = p(req);
    const d = parseBody(colorNoteSchema, req.body);
    reply.code(201);
    return addColorNote(id, d, req.user!);
  });
  r.post('/customers/:id(^\\d+$)/photos', { ...write, raw: { type: 'image/jpeg', limit: 500 * 1024 } }, async (req, reply) => {
    const id = p(req);
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'Пришлите фото JPEG', 'VALIDATION');
    const visitId = Number((req.query as Record<string, unknown>).visitId);
    const photo = await addPhoto(id, req.body, Number.isInteger(visitId) && visitId > 0 ? visitId : null, req.user!);
    reply.code(201);
    return photo;
  });
  r.get('/photos/:id(^\\d+$)', {}, async (req, reply) => {
    const bytes = await photoBytes(p(req));
    return reply.type('image/jpeg').header('Cache-Control', 'private, max-age=3600').send(bytes);
  });
  r.post('/photos/:id(^\\d+$)/hide', write, async (req) => hidePhoto(p(req), req.user!));
}
