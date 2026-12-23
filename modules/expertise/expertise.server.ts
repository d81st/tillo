import { fn, HttpError } from '@hub/kit';
import { downloadConclusion } from './conclusion/conclusion.service.js';
import { detailsPatchSchema, normsQuery, partsQuery } from './expertise.details.schema.js';
import { getCaseDetail, listCaseEvents, listNorms, listPartSuggestions, saveCaseDetails } from './expertise.details.service.js';
import { createExpert, deleteExpert, listExperts, updateExpert } from './expertise.experts.js';
import {
  caseIdSchema,
  conclusionSchema,
  detailsInputSchema,
  expertIdSchema,
  expertsListSchema,
  listQuery,
  payCaseInputSchema,
  saveCaseSchema,
  saveExpertSchema,
  statusInputSchema,
} from './expertise.schema.js';
import { createCase, listCases, payCase, setCaseStatus, updateCase } from './expertise.service.js';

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

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/**
 * Серверные функции автоэкспертизы (учебник, глава 20): дела ведёт офис («expertise.manage»), деньги принимает
 * «expertise.pay», эксперт («expertise.own») видит свои дела, отмечает ход работы и заполняет заключение.
 * Права — те же, что у адресов /api/expertise.
 */
const expertise = fn.meta({ module: 'expertise', live: ['expertise'] });
const view = expertise.meta({ perms: ['expertise.manage', 'expertise.pay', 'expertise.own', 'reports.view'] });
const manage = expertise.meta({ perms: ['expertise.manage'] });
const work = expertise.meta({ perms: ['expertise.manage', 'expertise.own'] });

export const expertiseFns = {
  cases: {
    /** Дела по автоэкспертизе */
    list: view
      .route({ method: 'GET' })
      .input(listQuery)
      .handler(({ input, context }) => listCases(input, context.user)),
    /** Новое дело (без id) или изменение основных данных */
    save: manage
      .input(saveCaseSchema)
      .handler(({ input: { id, ...d }, context }) => (id ? updateCase(id, d, context.user) : createCase(d, context.user))),
    /** Сменить состояние дела */
    setStatus: work.input(statusInputSchema).handler(({ input, context }) => setCaseStatus(input.id, input.status, context.user)),
    /** Принять оплату по делу */
    pay: expertise
      .meta({ perms: ['expertise.pay'] })
      .input(payCaseInputSchema)
      .handler(({ input: { id, ...d }, context }) => payCase(id, d, context.user)),
    /** Дело с данными заключения и итогами: смотрят все, кому открыто дело */
    get: view
      .route({ method: 'GET' })
      .input(caseIdSchema)
      .handler(({ input, context }) => getCaseDetail(input.id, context.user)),
    /** Автосохранение данных заключения: офис и назначенный эксперт (проверка — в сервисе) */
    saveDetails: work
      .input(detailsInputSchema)
      .handler(({ input: { id, ...patch }, context }) => saveCaseDetails(id, parseDetailsPatch(patch), context.user)),
    /** История дела */
    events: view
      .route({ method: 'GET' })
      .input(caseIdSchema)
      .handler(({ input, context }) => listCaseEvents(input.id, context.user)),
    /**
     * Заключение в Word — файл в ответе. Обычное скачивание — выдача (запоминается: «изменено после скачивания»),
     * поэтому функция изменяющая; check — проверка в офисе, не выдача. Неполное дело — 409 со списком, чего не хватает.
     * Ответ — файл: без ключа повтора (повторная выдача того же заключения безопасна).
     */
    conclusion: work.meta({ fileOutput: true }).input(conclusionSchema).handler(async ({ input, context }) => {
      const f = await downloadConclusion(input.id, context.user, { check: !!input.check });
      context.reply.header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff');
      return new File([new Uint8Array(f.bytes)], f.name, { type: DOCX });
    }),
  },
  experts: {
    /** Эксперты */
    list: manage
      .route({ method: 'GET' })
      .input(expertsListSchema)
      .handler(({ input }) => listExperts(!!input.all)),
    /** Новый эксперт (без id) или изменение имени и активности */
    save: manage
      .input(saveExpertSchema)
      .handler(({ input: { id, ...d }, context }) => (id ? updateExpert(id, d, context.user) : createExpert(d, context.user))),
    /** Убрать эксперта */
    remove: manage.input(expertIdSchema).handler(async ({ input, context }) => {
      await deleteExpert(input.id, context.user);
      return { ok: true };
    }),
  },
  /** Нормы времени для подбора работ (сборник большой: браузер хранит копию по ETag) */
  norms: work
    .route({ method: 'GET' })
    .input(normsQuery)
    .handler(({ input }) => listNorms(input)),
  /** Подсказки названий и цен запчастей по прошлым делам */
  partSuggestions: work
    .route({ method: 'GET' })
    .input(partsQuery)
    .handler(({ input }) => listPartSuggestions(input.model)),
};
