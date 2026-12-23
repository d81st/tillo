import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { fromRpcError, inputIssue, isRead, listProcedures, metaOf, mountRpc, serverFns, toRpcError } from './server.js';
import { createRpcClient, type Failure } from './client.js';

// Маленькое приложение: прослойка читает описание функции, проверяет «вход» по заголовку и переводит ошибки
type Ctx = { request: FastifyRequest; reply: FastifyReply };
type Meta = { open?: boolean; topic?: string };
const seen: Array<{ path: string; read: boolean; topic?: string }> = [];

const base = serverFns<Ctx, Meta>({}).use(async ({ context, procedure, path, next }) => {
  try {
    const meta = metaOf<Meta>(procedure);
    if (!meta.open && context.request.headers.authorization !== 'Bearer ok') throw toRpcError({ status: 401, body: { error: 'Нужен вход', code: 'AUTH_REQUIRED' } });
    const result = await next({ context: { user: 'Анна' } });
    seen.push({ path: path.join('.'), read: isRead(procedure), topic: meta.topic });
    return result;
  } catch (err) {
    const issue = inputIssue(err);
    if (issue) throw toRpcError({ status: 400, body: { error: 'Неверные данные', code: 'VALIDATION', field: issue.path[0] } });
    throw err;
  }
});

class Boom extends Error {}

const router = {
  ping: base.meta({ open: true }).route({ method: 'GET' }).handler(() => 'pong'),
  notes: {
    add: base
      .meta({ topic: 'notes' })
      .input(z.object({ text: z.string().min(1), at: z.date() }))
      .handler(({ input, context }) => ({ by: context.user, text: input.text, at: input.at })),
    fail: base.handler((): never => {
      throw toRpcError({ status: 409, body: { error: 'Уже занято', code: 'CONFLICT', field: 'name' } });
    }),
    crash: base.handler((): never => {
      throw new Boom('секрет сервера');
    }),
  },
  files: {
    /** Файл во входе: oRPC шлёт multipart, функция получает File */
    upload: base
      .input(z.object({ name: z.string(), file: z.file().max(1000) }))
      .handler(async ({ input }) => ({ name: input.name, size: input.file.size, type: input.file.type, text: await input.file.text() })),
    /** Свой предел запроса (files.limit по запросу): большой файл только здесь */
    uploadLarge: base.input(z.object({ file: z.file().max(10_000) })).handler(({ input }) => ({ size: input.file.size })),
    /** Файл в ответе: клиент получает File с тем же содержимым и типом */
    download: base
      .route({ method: 'GET' })
      .input(z.object({ id: z.number() }))
      .handler(({ input }) => new File([`файл ${input.id}`], `${input.id}.txt`, { type: 'text/plain' })),
  },
};

const app = Fastify();
mountRpc(app, { router, prefix: '/rpc', context: (request, reply) => ({ request, reply }), files: { limit: (request) => (request.url.endsWith('/files/uploadLarge') ? 16_384 : 4096) } });
let url = '';

class AppError extends Error {
  constructor(
    public status: number,
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}

const client = (token?: string) =>
  createRpcClient<typeof router>({
    url: `${url}/rpc`,
    fetch: (request) => {
      if (token) request.headers.set('Authorization', `Bearer ${token}`);
      return fetch(request);
    },
    toError: (f: Failure) => new AppError(f.status, f.body.error, f.body.field as string | undefined),
  });

before(async () => {
  url = await app.listen({ port: 0, host: '127.0.0.1' });
});
after(() => app.close());

test('вызов с типами: вход, контекст прослойки и даты туда и обратно', async () => {
  const at = new Date('2026-12-19T10:00:00Z');
  const r = await client('ok').notes.add({ text: 'привет', at });
  assert.equal(r.by, 'Анна');
  assert.ok(r.at instanceof Date, 'дата приходит датой, а не строкой');
  assert.equal(r.at.getTime(), at.getTime());
  assert.deepEqual(seen.at(-1), { path: 'notes.add', read: false, topic: 'notes' });
});

test('открытая функция только для чтения — без входа', async () => {
  assert.equal(await client().ping(), 'pong');
  assert.equal(seen.at(-1)?.read, true);
});

test('ошибка прослойки и ошибка функции доходят до экрана своим кодом, текстом и полем', async () => {
  await assert.rejects(client().notes.add({ text: 'x', at: new Date() }), (e: AppError) => e.status === 401 && e.message === 'Нужен вход');
  await assert.rejects(client('ok').notes.fail(), (e: AppError) => e.status === 409 && e.message === 'Уже занято' && e.field === 'name');
});

test('неверный вход: 400 с полем, до функции дело не доходит', async () => {
  const before = seen.length;
  await assert.rejects(client('ok').notes.add({ text: '', at: new Date() }), (e: AppError) => e.status === 400 && e.field === 'text');
  assert.equal(seen.length, before);
});

test('чужая ошибка не раскрывает текст: 500 без подробностей', async () => {
  await assert.rejects(client('ok').notes.crash(), (e: AppError) => e.status === 500 && !e.message.includes('секрет'));
});

test('адрес без функции — 404 в виде { error }', async () => {
  const res = await fetch(`${url}/rpc/nope`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 404);
  assert.equal(((await res.json()) as { error: string }).error, 'Not found');
});

test('вызов функции на сервере: те же прослойки и та же ошибка, что снаружи', async () => {
  const ping = listProcedures<Meta>(router).find((p) => p.path.join('.') === 'ping')!;
  assert.equal(await ping.call({}, { request: { headers: {} }, reply: {} }), 'pong');
  const add = listProcedures<Meta>(router).find((p) => p.path.join('.') === 'notes.add')!;
  await assert.rejects(add.call({}, { request: { headers: {} }, reply: {} }), (e) => fromRpcError(e)?.status === 401);
});

test('список функций с описанием', () => {
  const list = listProcedures<Meta>(router).map((p) => [p.path.join('.'), p.read, p.meta.open ?? false]);
  assert.deepEqual(listProcedures<Meta>(router).find((p) => p.path.join('.') === 'files.upload')?.inputKeys, ['name', 'file']);
  assert.deepEqual(list, [
    ['ping', true, true],
    ['notes.add', false, false],
    ['notes.fail', false, false],
    ['notes.crash', false, false],
    ['files.upload', false, false],
    ['files.uploadLarge', false, false],
    ['files.download', true, false],
  ]);
});

test('файлы: во входе — multipart с лимитом размера, в ответе — File', async () => {
  const photo = new File(['привет'], 'a.txt', { type: 'text/plain' });
  const r = await client('ok').files.upload({ name: 'снимок', file: photo });
  assert.deepEqual(r, { name: 'снимок', size: photo.size, type: 'text/plain', text: 'привет' });
  // Больше лимита функции (схема) — 400; больше лимита запроса — 413 до чтения тела
  await assert.rejects(client('ok').files.upload({ name: 'x', file: new File(['x'.repeat(2000)], 'b.txt') }), (e: AppError) => e.status === 400 && e.field === 'file');
  await assert.rejects(client('ok').files.upload({ name: 'x', file: new File(['x'.repeat(5000)], 'c.txt') }), (e: AppError) => e.status === 413);
  // Предел по запросу: у функции больших файлов он свой, у остальных — прежний
  assert.deepEqual(await client('ok').files.uploadLarge({ file: new File(['x'.repeat(9000)], 'd.txt') }), { size: 9000 });
  await assert.rejects(client('ok').files.uploadLarge({ file: new File(['x'.repeat(20_000)], 'e.txt') }), (e: AppError) => e.status === 413);
  const file = await client('ok').files.download({ id: 7 });
  assert.ok(file instanceof Blob);
  assert.equal(await file.text(), 'файл 7');
  assert.equal(file.type, 'text/plain');
});

test('файлы: JSON-функции той же области работают как раньше', async () => {
  assert.equal(await client().ping(), 'pong');
});
