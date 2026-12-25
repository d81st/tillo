import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AnyRouter } from '@tillo/rpc/server';
import { inputIssue, isRead, listProcedures, metaOf, mountRpc, serverFns, toRpcError } from '@tillo/rpc/server';
import { withBusinessContext } from '../db/pool.js';
import { assertSubscribed, authenticate, can, type AuthUser } from '../middleware/auth.js';
import { errorResponse, HttpError } from '../middleware/errors.js';
import { claimRequest, finishClaim, releaseClaim } from '../middleware/idempotency.js';
import { MODULE_LABELS, type ModuleKey } from '../core/lib/modules.js';
import type { Permission } from '../core/lib/permissions.js';
import { RateLimited, type RateLimiter } from './rate-limit.js';
import { withClaim } from '../core/lib/claim.js';
import { collectChanges, countWrite, publishChanges } from '../core/live/index.js';

/**
 * Серверные функции Tillo (учебник, глава 6; docs/archive/FULLSTACK_PLAN.md, раздел 5): oRPC (пакет @tillo/rpc) и прослойка,
 * которая делает для каждой функции то же, что nativeApi (http/native.ts) — для адреса:
 * вход → модуль → preGuard → права → guard → лимит частоты → контекст бизнеса (RLS) → ключ повтора → функция →
 * живые темы после успеха. Ошибки — та же errorResponse: экран получает `{ error, code, field }` и тот же код ответа.
 *
 * ```ts
 * export const create = fn
 *   .meta({ module: 'expenses', perms: ['expenses.manage'], live: ['expenses'] })
 *   .input(createExpenseSchema)
 *   .handler(({ input, context }) => createExpense(input, context.user.id));
 * ```
 * Функция, которая только читает, объявляется `.route({ method: 'GET' })`: без ключа повтора и живых тем;
 * при закончившейся подписке она работает, а изменяющая — нет (как GET и POST у адресов).
 */

/** Описание серверной функции — те же настройки, что у адреса (RouteOptions), и живые темы */
export type FnMeta = {
  /** Модуль бизнеса должен быть включён; несколько — все */
  module?: ModuleKey | ModuleKey[];
  /** Нужно одно из прав */
  perms?: Permission[];
  /** Своя проверка сотрудника до прав */
  preGuard?: (user: AuthUser) => void;
  /** Своя проверка сотрудника после прав */
  guard?: (user: AuthUser) => void;
  /** Ограничение частоты: у открытой функции — первым, у функции со входом — после входа и прав */
  rateLimit?: RateLimiter;
  /** Темы живых данных, о которых узнают экраны после успешного изменения (у читающей функции не действуют) */
  live?: string[];
  /** Функция без входа (ставит openFn): проверка безопасности сверяет их список */
  open?: boolean;
  /** Текст ошибки неверного входа, когда у схемы нет своего текста по-русски (как третий аргумент parseBody) */
  invalid?: string;
  /**
   * Ответ — файл (заключение в Word и т.п.): без ключа повтора. Запомненный ответ хранится как JSON, и файл при повторе
   * пришёл бы пустым объектом; поэтому повтор с тем же ключом выполняет функцию заново. Ставить, только если это безопасно.
   */
  fileOutput?: boolean;
  /**
   * Функция выдаёт cookie входа (смена бизнеса, смена пароля, новый бизнес): без ключа повтора. Запомненный ответ
   * вернул бы старый токен без cookie — устройство осталось бы без сессии.
   */
  setsCookie?: boolean;
  /** В ответе секрет, который показывают один раз (ключ API): без ключа повтора — запомненный ответ лежал бы в базе открытым */
  secretOutput?: boolean;
  /**
   * Файл во входе больше обычного предела запроса (1 МБ): свой предел запроса целиком, в байтах — вложения дела,
   * шаблон документа. Размер самого файла по-прежнему проверяет схема входа (`z.file().max(...)`).
   */
  fileLimit?: number;
};

interface FnContext {
  request: FastifyRequest;
  reply: FastifyReply;
}

const base = serverFns<FnContext, FnMeta>({});

/** Функция вошедшего сотрудника: `context.user` */
export const fn = base.use(async ({ context, procedure, path, next }, input) => {
  const meta = metaOf<FnMeta>(procedure);
  if (meta.open) throw new Error(`Серверная функция ${path.join('.')}: open — только через openFn`);
  return guarded(context, path, meta, async () => {
    const read = isRead(procedure);
    const user = await checkUser(context.request, context.reply, meta, path, read);
    return withBusinessContext(user.businessId, () => run(context, read, meta, user, input, () => next({ context: { user } })), user.id);
  });
});

/** Функция без входа (вход, регистрация, страницы для гостей) — только осознанно */
export const openFn = base.meta({ open: true }).use(async ({ context, procedure, path, next }, input) =>
  guarded(context, path, metaOf<FnMeta>(procedure), async () => {
    const meta = metaOf<FnMeta>(procedure);
    if (meta.rateLimit) await meta.rateLimit(context.request, context.reply);
    return run(context, isRead(procedure), meta, undefined, input, () => next({ context: {} }));
  }),
);

/** Адрес функции для проверок входа: /api/<модуль>/<функция> — те же правила, что у адресов (суперадмин, подписка) */
const logicalPath = (path: readonly string[]) => `/api/${path.join('/')}`;

async function checkUser(request: FastifyRequest, reply: FastifyReply, meta: FnMeta, path: readonly string[], read: boolean): Promise<AuthUser> {
  // Читающая функция — как GET у адреса: при закончившейся подписке данные видны
  const method = read ? 'GET' : 'POST';
  const user = request.apiUser ?? (await authenticate(request.headers.authorization, method, logicalPath(path)));
  if (request.apiUser) assertSubscribed(user, method, logicalPath(path));
  request.user = user;
  // Для строки журнала (server.ts)
  (request.raw as { user?: AuthUser }).user = user;
  for (const m of meta.module === undefined ? [] : ([] as ModuleKey[]).concat(meta.module)) {
    if (!user.modules.includes(m)) throw new HttpError(403, `Модуль «${MODULE_LABELS[m]}» выключен в настройках клуба`, 'MODULE_OFF');
  }
  meta.preGuard?.(user);
  if (meta.perms && !meta.perms.some((p) => can(user, p))) throw new HttpError(403, 'Недостаточно прав для этого действия', 'FORBIDDEN');
  meta.guard?.(user);
  if (meta.rateLimit) await meta.rateLimit(request, reply);
  return user;
}

/**
 * Ключ повтора и живые темы вокруг функции — как respond() у адресов. Ответ oRPC всегда 200, поэтому повтор
 * отдаёт запомненный результат и заголовок Idempotent-Replayed.
 */
async function run<R extends { output: unknown }>(
  context: FnContext,
  read: boolean,
  meta: FnMeta,
  user: AuthUser | undefined,
  input: unknown,
  next: () => R | PromiseLike<R>,
): Promise<R> {
  const { request, reply } = context;
  // Ответ читающей функции service worker экрана запоминает для офлайн-режима (apps/desk/public/sw.js)
  if (read) reply.header('X-Tillo-Read', '1');
  const claim = read || meta.fileOutput || meta.setsCookie || meta.secretOutput ? null : await claimRequest(request.raw, user, 'POST', request.url, input ?? null);
  if (claim?.replay) {
    reply.header('Idempotent-Replayed', 'true');
    return { output: claim.replay.body, context: {} } as unknown as R;
  }
  const work = withClaim(claim && { ...claim.owner, key: claim.key }, () => collectChanges(async () => next()));
  let result: R;
  try {
    result = await work.result;
  } catch (err) {
    if (claim) await releaseClaim(claim);
    throw err;
  }
  if (!read) countWrite(user?.businessId);
  if (claim) await finishClaim(claim, 200, true, result.output);
  if (!read && meta.live?.length) {
    const mine = work.changes.get(null) ?? new Set<string>();
    for (const t of meta.live) mine.add(t);
    work.changes.set(null, mine);
  }
  publishChanges(work.changes, user?.businessId ?? null);
  return result;
}

/**
 * Любая ошибка → ответ, как у адресов: errorResponse (тексты, коды, журнал и сообщение о сбое в Telegram для 500).
 * Неверный вход (схема) — 400 «VALIDATION» с полем; текст схемы — если он по-русски, иначе meta.invalid или «Неверные данные»
 * (как parseBody с третьим аргументом).
 */
async function guarded<T>(context: FnContext, path: readonly string[], meta: FnMeta, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof RateLimited) throw toRpcError({ status: 429, body: err.body as { error: string } });
    const issue = inputIssue(err);
    const e = issue ? new HttpError(400, /[а-яё]/i.test(issue.message) ? issue.message : (meta.invalid ?? 'Неверные данные'), 'VALIDATION', issue.path[0]) : err;
    const user = context.request.user;
    const { status, body } = errorResponse(e, {
      method: 'POST',
      path: `/api/rpc/${path.join('/')}`,
      businessId: user?.businessId,
      userId: user?.id,
      requestId: context.request.id,
    });
    throw toRpcError({ status, body: body as { error: string } });
  }
}

/** Подключить дерево функций: POST /api/rpc/<модуль>/<функция> (внутри nativeApi — общие заголовки, разбор JSON, журнал) */
export function mountServerFns(api: FastifyInstance, router: AnyRouter): void {
  const fileLimits = new Map(
    listProcedures<FnMeta>(router)
      .filter((p) => p.meta.fileLimit)
      .map((p) => [`/api/rpc/${p.path.join('/')}`, p.meta.fileLimit!]),
  );
  mountRpc<FnContext>(api, {
    router,
    prefix: '/api/rpc',
    context: (request, reply) => ({ request, reply }),
    notFound: { status: 404, body: { error: 'Not found' } },
    // Файлы во входе (фото клиента салона и др.): запрос целиком — не больше 1 МБ или meta.fileLimit функции;
    // предел самого файла — в схеме функции
    files: {
      limit: (request) => fileLimits.get(request.url.split('?')[0]) ?? 1024 * 1024,
      tooLarge: () => new HttpError(413, 'Файл слишком большой', 'TOO_LARGE'),
    },
  });
}
