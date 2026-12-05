import { Router } from 'express';
import { requireModule } from '../../core/lib/modules.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { caseSchema, listQuery, payCaseSchema, statusSchema } from './expertise.schema.js';
import { detailsPatchSchema, normsQuery, partsQuery } from './expertise.details.schema.js';
import { getCaseDetail, listNorms, listPartSuggestions, saveCaseDetails } from './expertise.details.service.js';
import { downloadConclusion } from './conclusion/conclusion.service.js';
import { createCase, listCases, listExperts, payCase, setCaseStatus, updateCase } from './expertise.service.js';

/**
 * Автоэкспертиза: дела ведёт офис («expertise.manage»), деньги принимает «expertise.pay»,
 * эксперт («expertise.own») видит свои дела и отмечает ход работы.
 */
export const expertiseRouter = Router();
expertiseRouter.use(authRequired, requireModule('expertise'));

const VIEW = ['expertise.manage', 'expertise.pay', 'expertise.own', 'reports.view'] as const;

expertiseRouter.get('/cases', requirePerm(...VIEW), asyncHandler(async (req, res) => res.json(await listCases(parseBody(listQuery, req.query), req.user!))));
expertiseRouter.get('/experts', requirePerm('expertise.manage'), asyncHandler(async (_req, res) => res.json(await listExperts())));
expertiseRouter.post('/cases', requirePerm('expertise.manage'), asyncHandler(async (req, res) => res.status(201).json(await createCase(parseBody(caseSchema, req.body), req.user!))));
expertiseRouter.put('/cases/:id(\\d+)', requirePerm('expertise.manage'), asyncHandler(async (req, res) => res.json(await updateCase(parseId(req.params.id), parseBody(caseSchema, req.body), req.user!))));
expertiseRouter.post('/cases/:id(\\d+)/status', requirePerm('expertise.manage', 'expertise.own'), asyncHandler(async (req, res) => res.json(await setCaseStatus(parseId(req.params.id), parseBody(statusSchema, req.body).status, req.user!))));
expertiseRouter.post('/cases/:id(\\d+)/pay', requirePerm('expertise.pay'), asyncHandler(async (req, res) => res.json(await payCase(parseId(req.params.id), parseBody(payCaseSchema, req.body), req.user!))));

// Данные заключения: смотрят все, кому открыто дело; правят офис и назначенный эксперт (проверка — в сервисе)
expertiseRouter.get('/cases/:id(\\d+)', requirePerm(...VIEW), asyncHandler(async (req, res) => res.json(await getCaseDetail(parseId(req.params.id), req.user!))));
expertiseRouter.patch('/cases/:id(\\d+)/details', requirePerm('expertise.manage', 'expertise.own'), asyncHandler(async (req, res) => res.json(await saveCaseDetails(parseId(req.params.id), parseBody(detailsPatchSchema, req.body), req.user!))));
// Нормы времени для подбора работ: сборник большой, браузер хранит копию по ETag
expertiseRouter.get('/norms', requirePerm('expertise.manage', 'expertise.own'), asyncHandler(async (req, res) => res.json(await listNorms(parseBody(normsQuery, req.query)))));
// Подсказки названий и цен запчастей по прошлым делам
expertiseRouter.get('/part-suggestions', requirePerm('expertise.manage', 'expertise.own'), asyncHandler(async (req, res) => res.json(await listPartSuggestions(parseBody(partsQuery, req.query).model))));
// Заключение в Word: офис и назначенный эксперт; по неполному делу — 409 со списком, чего не хватает. ?check=1 — проверка, не выдача
expertiseRouter.get(
  '/cases/:id(\\d+)/conclusion',
  requirePerm('expertise.manage', 'expertise.own'),
  asyncHandler(async (req, res) => {
    const f = await downloadConclusion(parseId(req.params.id), req.user!, { check: req.query.check === '1' });
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Length': String(f.bytes.length),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(f.bytes);
  }),
);
