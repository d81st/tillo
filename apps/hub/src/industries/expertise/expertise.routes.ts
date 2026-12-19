import type { FastifyRequest } from 'fastify';
import { sendBytes, withDefaults, type NativeRoutes, type RouteOptions } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { caseSchema, expertSchema, listQuery, payCaseSchema, statusSchema } from './expertise.schema.js';
import { detailsPatchSchema, normsQuery, partsQuery } from './expertise.details.schema.js';
import { getCaseDetail, listCaseEvents, listNorms, listPartSuggestions, saveCaseDetails } from './expertise.details.service.js';
import { downloadConclusion } from './conclusion/conclusion.service.js';
import { createExpert, deleteExpert, listExperts, updateExpert } from './expertise.experts.js';
import { createCase, listCases, payCase, setCaseStatus, updateCase } from './expertise.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);
const query = (req: FastifyRequest) => req.query as Record<string, unknown>;

/**
 * Разбор правки данных заключения: при ошибке в `field` — само поле («carColor», «plate»), а не «details»: экран по нему
 * откладывает только это поле (например, год на середине набора) и сохраняет остальные.
 */
function parseDetailsPatch(body: unknown) {
  const r = detailsPatchSchema.safeParse(body);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const path = issue?.path ?? [];
  const field = path.length > 1 && (path[0] === 'details' || path[0] === 'basics') ? String(path[1]) : path.length ? String(path[0]) : undefined;
  const msg = issue && /[а-яё]/i.test(issue.message) ? issue.message : 'Неверные данные';
  throw new HttpError(400, msg, 'VALIDATION', field);
}

const VIEW: RouteOptions = { perms: ['expertise.manage', 'expertise.pay', 'expertise.own', 'reports.view'] };
const MANAGE: RouteOptions = { perms: ['expertise.manage'] };
const WORK: RouteOptions = { perms: ['expertise.manage', 'expertise.own'] };

/**
 * Автоэкспертиза: дела ведёт офис («expertise.manage»), деньги принимает «expertise.pay»,
 * эксперт («expertise.own») видит свои дела и отмечает ход работы. Родные маршруты Fastify.
 */
export const expertiseRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { module: 'expertise' });
  r.get('/cases', VIEW, async (req) => listCases(parseBody(listQuery, req.query), req.user!));
  r.get('/experts', MANAGE, async (req) => listExperts(query(req).all === '1'));
  r.post('/experts', MANAGE, async (req, reply) => {
    const out = await createExpert(parseBody(expertSchema, req.body), req.user!);
    reply.code(201);
    return out;
  });
  r.put('/experts/:id(^\\d+$)', MANAGE, async (req) => updateExpert(id(req), parseBody(expertSchema, req.body), req.user!));
  r.delete('/experts/:id(^\\d+$)', MANAGE, async (req) => {
    await deleteExpert(id(req), req.user!);
    return { ok: true };
  });
  r.post('/cases', MANAGE, async (req, reply) => {
    const out = await createCase(parseBody(caseSchema, req.body), req.user!);
    reply.code(201);
    return out;
  });
  r.put('/cases/:id(^\\d+$)', MANAGE, async (req) => updateCase(id(req), parseBody(caseSchema, req.body), req.user!));
  r.post('/cases/:id(^\\d+$)/status', WORK, async (req) => setCaseStatus(id(req), parseBody(statusSchema, req.body).status, req.user!));
  r.post('/cases/:id(^\\d+$)/pay', { perms: ['expertise.pay'] }, async (req) => payCase(id(req), parseBody(payCaseSchema, req.body), req.user!));

  // Данные заключения: смотрят все, кому открыто дело; правят офис и назначенный эксперт (проверка — в сервисе)
  r.get('/cases/:id(^\\d+$)', VIEW, async (req) => getCaseDetail(id(req), req.user!));
  r.patch('/cases/:id(^\\d+$)/details', WORK, async (req) => saveCaseDetails(id(req), parseDetailsPatch(req.body), req.user!));
  // Нормы времени для подбора работ: сборник большой, браузер хранит копию по ETag
  r.get('/norms', WORK, async (req) => listNorms(parseBody(normsQuery, req.query)));
  r.get('/cases/:id(^\\d+$)/events', VIEW, async (req) => listCaseEvents(id(req), req.user!));
  // Подсказки названий и цен запчастей по прошлым делам
  r.get('/part-suggestions', WORK, async (req) => listPartSuggestions(parseBody(partsQuery, req.query).model));
  // Заключение в Word: офис и назначенный эксперт; по неполному делу — 409 со списком, чего не хватает. ?check=1 — проверка, не выдача
  r.get('/cases/:id(^\\d+$)/conclusion', WORK, async (req, reply) => {
    const f = await downloadConclusion(id(req), req.user!, { check: query(req).check === '1' });
    return sendBytes(reply, f.bytes, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Length': String(f.bytes.length),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });
};
