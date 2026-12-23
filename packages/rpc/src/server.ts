/**
 * Серверные функции поверх oRPC — серверная часть (учебник, глава 6).
 *
 * Пакет ничего не знает о приложении: вход, права, база и живые данные подключает приложение своей прослойкой
 * (middleware oRPC), а здесь — то, что нужно любому серверу на Fastify:
 * - `serverFns` — заготовка с типом контекста и описанием функции (meta);
 * - `mountRpc` — подключение дерева функций к Fastify одним адресом (`POST <prefix>/<путь функции>`);
 * - `metaOf`, `isRead`, `inputIssue` — что прослойке нужно знать о вызываемой функции;
 * - `listProcedures` — все функции дерева с описанием (проверки безопасности, документация);
 * - `toRpcError` — ошибка в виде, привычном экрану (`{ error, ... }` и код ответа).
 */
import { call, isProcedure, os, ORPCError, ValidationError, type AnyProcedure, type AnyRouter, type Context } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Failure } from './errors.js';

export { fromRpcError, toRpcError, type Failure } from './errors.js';
export { ORPCError } from '@orpc/server';
/** Тип дерева функций — приложению не нужно знать про @orpc/server */
export type { AnyRouter } from '@orpc/server';

/**
 * Заготовка серверных функций: контекст (что приложение передаёт в каждый вызов) и описание функции по умолчанию.
 * Описание дополняется `.meta({...})` на каждом уровне — неглубоким слиянием, как в oRPC.
 */
export function serverFns<Ctx extends Context, Meta extends Record<string, unknown>>(defaults: Meta) {
  return os.$context<Ctx>().$meta<Meta>(defaults);
}

/** Описание вызываемой функции (то, что собрали `.meta()`) */
export function metaOf<Meta>(procedure: AnyProcedure): Meta {
  return procedure['~orpc'].meta as Meta;
}

/**
 * Функция только читает: объявлена `.route({ method: 'GET' })`. Остальные считаются изменяющими — для них
 * приложение включает ключ повтора и сообщает экранам о переменах. Тот же признак берёт и OpenAPI.
 */
export function isRead(procedure: AnyProcedure): boolean {
  return procedure['~orpc'].route.method === 'GET';
}

/** Имена полей входа-объекта (zod: `.shape`); вход не объект или без схемы — пусто */
function inputKeysOf(procedure: AnyProcedure): string[] {
  const shape = (procedure['~orpc'].inputSchema as { shape?: Record<string, unknown> } | undefined)?.shape;
  return shape ? Object.keys(shape) : [];
}

/**
 * Первая ошибка проверки входных данных (схема zod или любая Standard Schema): текст и путь к полю.
 * oRPC проверяет вход после прослоек, объявленных до `.input()`, и бросает ORPCError с причиной ValidationError.
 */
export function inputIssue(err: unknown): { message: string; path: string[] } | null {
  if (!(err instanceof ORPCError) || !(err.cause instanceof ValidationError)) return null;
  const issue = err.cause.issues[0];
  if (!issue) return { message: err.message, path: [] };
  const path = (issue.path ?? []).map((p) => String(typeof p === 'object' && p !== null ? p.key : p));
  return { message: issue.message, path };
}

export interface ProcedureInfo<Meta> {
  /** Путь в дереве: ['expenses', 'create'] → адрес `<prefix>/expenses/create`, вызов `rpc.expenses.create()` */
  path: string[];
  meta: Meta;
  read: boolean;
  /** Схема входа, если объявлена */
  inputSchema: unknown;
  /** Выполнить функцию на сервере — со всеми прослойками, как вызов снаружи; ошибка — ORPCError (fromRpcError) */
  call: (input: unknown, context: Context) => Promise<unknown>;
  /** Поля входа, если вход — объект zod (проверки безопасности подставляют номера в поля вида id / customerId) */
  inputKeys: string[];
}

/** Все функции дерева (лениво подгружаемые ветки не поддерживаются: дерево собирается целиком при старте) */
export function listProcedures<Meta = Record<string, unknown>>(router: AnyRouter, path: string[] = []): ProcedureInfo<Meta>[] {
  if (isProcedure(router)) return [{ path, meta: metaOf<Meta>(router), read: isRead(router), inputKeys: inputKeysOf(router), inputSchema: router['~orpc'].inputSchema, call: (input, context) => call(router, input, { context }) }];
  const out: ProcedureInfo<Meta>[] = [];
  for (const [key, child] of Object.entries(router as Record<string, AnyRouter>)) out.push(...listProcedures<Meta>(child, [...path, key]));
  return out;
}

export interface MountOptions<Ctx extends Context> {
  router: AnyRouter;
  /** Адрес дерева внутри Fastify-области, где подключаем: '/rpc' → POST /rpc/expenses/create */
  prefix: `/${string}`;
  /** Контекст вызова из запроса Fastify (обычно `{ request, reply }`) */
  context: (request: FastifyRequest, reply: FastifyReply) => Ctx;
  /** Ответ на адрес внутри prefix, которому не соответствует ни одна функция */
  notFound?: Failure;
  /**
   * Файлы во входе функций (`z.file()`): клиент oRPC отправляет такой вход как multipart/form-data, тело читает oRPC.
   * limit — наибольший размер запроса в байтах (число или по запросу — например, свой у функции загрузки больших
   * файлов); больше или без Content-Length — ошибка до чтения тела:
   * tooLarge() приложения (чтобы её перевёл свой обработчик ошибок) или Error со statusCode 413.
   * Без этой настройки multipart разбирает (или отвергает) сама область Fastify.
   */
  files?: { limit: number | ((request: FastifyRequest) => number); tooLarge?: () => Error };
}

/**
 * Подключить дерево функций к Fastify. Тело запроса oRPC читает сам; если область Fastify уже разобрала JSON
 * (свой разборщик), oRPC берёт готовый объект. Ошибки, брошенные внутри функций, превращает в ответ oRPC: код
 * ответа и тело — из ORPCError; всё остальное oRPC скрывает за «500», поэтому прослойка приложения должна
 * переводить свои ошибки сама (`toRpcError`).
 */
export function mountRpc<Ctx extends Context>(scope: FastifyInstance, opts: MountOptions<Ctx>): void {
  const handler = new RPCHandler(opts.router);
  const notFound = opts.notFound ?? { status: 404, body: { error: 'Not found', code: 'NOT_FOUND' } };
  const mount = (s: FastifyInstance) =>
    s.all(`${opts.prefix}/*`, async (request, reply) => {
      const { matched } = await handler.handle(request, reply, { prefix: opts.prefix, context: opts.context(request, reply) });
      if (!matched) return reply.code(notFound.status).type('application/json; charset=utf-8').send(JSON.stringify(notFound.body));
      return reply;
    });
  const files = opts.files;
  if (!files) {
    mount(scope);
    return;
  }
  // Своя область: разборщик multipart не трогает тело (его читает oRPC из потока) и проверяет только размер
  const tooLarge = files.tooLarge ?? (() => Object.assign(new Error('Файл слишком большой'), { statusCode: 413 }));
  void scope.register(async (s) => {
    s.addContentTypeParser('multipart/form-data', (request, _payload, done) => {
      const length = Number(request.headers['content-length']);
      const limit = typeof files.limit === 'function' ? files.limit(request) : files.limit;
      if (!Number.isFinite(length) || length > limit) {
        done(tooLarge(), undefined);
        return;
      }
      done(null, undefined);
    });
    mount(s);
  });
}
