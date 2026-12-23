// Описание API для чужих сайтов (учебник, глава 60): src/core/api/openapi.json — из самого кода, руками не правится.
//   node --import tsx scripts/openapi.mjs          — записать
//   node --import tsx scripts/openapi.mjs --check  — сверить: код изменился, а описание нет — ошибка (это делает тест)
// Вход функций — из схем zod, ответ — из типов TypeScript, пояснение — из комментария над функцией.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { z } from 'zod';

const HUB = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(HUB, 'src/core/api/openapi.json');
process.env.DATABASE_URL ??= 'postgresql://none';
process.env.JWT_SECRET ??= 'x'.repeat(40);

const { API_FNS } = await import('../src/api-fns.ts');
const { apiFunctions } = await import('../src/http/public-api.ts');
const { MODULE_LABELS } = await import('../src/core/lib/modules.ts');

/* ---------- Ответы: тип TypeScript → JSON Schema ---------- */

const configPath = join(HUB, 'tsconfig.json');
const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(configPath, ts.sys.readFile).config, ts.sys, HUB);
const program = ts.createProgram([join(HUB, 'src/api-fns.ts')], { ...parsed.options, noEmit: true });
const checker = program.getTypeChecker();
const source = program.getSourceFile(join(HUB, 'src/api-fns.ts'));
const apiSymbol = checker.getExportsOfModule(checker.getSymbolAtLocation(source)).find((s) => s.name === 'API_FNS');
const typeOf = (symbol) => checker.getTypeOfSymbolAtLocation(symbol, source);

const components = {};
const names = new Map();
const F = ts.TypeFlags;

/** Имя общего описания — только у интерфейсов и типов проекта: у них есть смысл вне одной функции */
function sharedName(type) {
  const symbol = type.aliasSymbol ?? type.symbol;
  const file = symbol?.declarations?.[0]?.getSourceFile().fileName ?? '';
  if (!symbol || symbol.name.startsWith('__') || file.includes('node_modules') || type.aliasTypeArguments?.length || type.typeArguments?.length) return null;
  return symbol.name;
}

function schemaOf(type, stack = []) {
  if (type.flags & (F.Any | F.Unknown)) return {};
  if (type.flags & (F.Undefined | F.Void | F.Null)) return { type: 'null' };
  if (type.isStringLiteral() || type.isNumberLiteral()) return { const: type.value };
  if (type.flags & F.BooleanLiteral) return { const: checker.typeToString(type) === 'true' };
  if (type.flags & F.StringLike) return { type: 'string' };
  if (type.flags & F.NumberLike) return { type: 'number' };
  if (type.flags & F.BooleanLike) return { type: 'boolean' };
  if (type.isUnion()) return unionOf(type, stack);
  const name = type.symbol?.name;
  if (name === 'Date') return { type: 'string', format: 'date-time' };
  if (checker.isTupleType(type)) return { type: 'array', prefixItems: checker.getTypeArguments(type).map((t) => schemaOf(t, stack)) };
  if (checker.isArrayType(type)) return { type: 'array', items: schemaOf(checker.getTypeArguments(type)[0], stack) };

  const shared = sharedName(type);
  if (shared) {
    if (!names.has(type)) {
      // Одинаковые имена в разных модулях — разные описания
      let key = shared;
      for (let i = 2; key in components; i++) key = `${shared}${i}`;
      names.set(type, key);
      components[key] = {};
      components[key] = objectOf(type, []);
    }
    return { $ref: `#/components/schemas/${names.get(type)}` };
  }
  if (stack.includes(type)) return {};
  return objectOf(type, [...stack, type]);
}

function unionOf(type, stack) {
  // Поле может отсутствовать — это «не обязательно», а не отдельное значение
  const parts = type.types.filter((t) => !(t.flags & F.Undefined));
  const nullable = parts.some((t) => t.flags & F.Null);
  const rest = parts.filter((t) => !(t.flags & F.Null));
  const literals = rest.filter((t) => t.isStringLiteral() || t.isNumberLiteral());
  const bools = rest.filter((t) => t.flags & F.BooleanLiteral);
  const out = [];
  if (literals.length) out.push({ enum: literals.map((t) => t.value).sort() });
  if (bools.length === 2) out.push({ type: 'boolean' });
  else out.push(...bools.map((t) => schemaOf(t, stack)));
  for (const t of rest) if (!literals.includes(t) && !bools.includes(t)) out.push(schemaOf(t, stack));
  if (nullable) out.push({ type: 'null' });
  const unique = [...new Map(out.map((s) => [JSON.stringify(s), s])).values()].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  return unique.length === 1 ? unique[0] : { anyOf: unique };
}

function objectOf(type, stack) {
  const index = checker.getIndexTypeOfType(type, ts.IndexKind.String);
  const properties = {};
  const required = [];
  for (const p of checker.getPropertiesOfType(type)) {
    const t = typeOf(p);
    if (checker.getSignaturesOfType(t, ts.SignatureKind.Call).length) continue;
    const doc = textOf(p);
    const s = schemaOf(t, stack);
    properties[p.name] = doc ? { ...s, description: doc } : s;
    if (!(p.flags & ts.SymbolFlags.Optional) && !(t.isUnion() && t.types.some((x) => x.flags & F.Undefined))) required.push(p.name);
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}), ...(index ? { additionalProperties: schemaOf(index, stack) } : {}) };
}

const textOf = (symbol) => ts.displayPartsToString(symbol.getDocumentationComment(checker)).replace(/\s+/g, ' ').trim();

/** Функция в дереве типов: её ответ (тип, который возвращает обработчик) и комментарий */
function typed(path) {
  let symbol = apiSymbol;
  for (const key of path) {
    symbol = checker.getPropertyOfType(typeOf(symbol), key);
    if (!symbol) throw new Error(`нет в типах: ${path.join('.')}`);
  }
  const def = checker.getPropertyOfType(typeOf(symbol), '~orpc');
  const output = checker.getPropertyOfType(typeOf(def), 'outputSchema');
  // Schema<Вход, Выход>: выход — в описании Standard Schema
  const standard = checker.getPropertyOfType(checker.getNonNullableType(typeOf(output)), '~standard');
  const types = checker.getPropertyOfType(typeOf(standard), 'types');
  const out = checker.getPropertyOfType(checker.getNonNullableType(typeOf(types)), 'output');
  return { type: typeOf(out), doc: textOf(symbol) };
}

/* ---------- Документ ---------- */

const inputOf = (schema) => {
  if (!schema) return null;
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  delete json.$schema;
  // «Целое число» zod описывает пределами точности JavaScript — чужому сайту они ничего не говорят
  const clean = JSON.parse(JSON.stringify(json), (k, v) => (typeof v === 'number' && Math.abs(v) === Number.MAX_SAFE_INTEGER ? undefined : v));
  return JSON.stringify(clean).length > 40 ? clean : null;
};
const error = { description: 'Отказ: текст для человека, код для программы и, если дело в поле, его имя', content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } } };
const json = (schema) => ({ 'application/json': { schema } });

const paths = {
  '/me': {
    post: {
      tags: ['вход'], operationId: 'me', summary: 'Проверить ключ: бизнес, включённые модули, от чьего имени работает и с какими правами',
      responses: { 200: { description: 'Готово', content: json({ type: 'object' }) }, 401: error },
    },
  },
  '/session': {
    post: {
      tags: ['вход'], operationId: 'session', summary: 'Вход сотрудника на вашем сайте: дальше его действия — от его имени (заголовок X-Tillo-Session)',
      requestBody: { required: true, content: json({ type: 'object', properties: { username: { type: 'string' }, password: { type: 'string' } }, required: ['username', 'password'] }) },
      responses: { 200: { description: 'Готово', content: json({ type: 'object', properties: { session: { type: 'string' }, expiresAt: { type: 'string', format: 'date-time' }, employee: { type: 'object' } }, required: ['session', 'expiresAt', 'employee'] }) }, 401: error, 403: error },
    },
  },
};
for (const f of apiFunctions(API_FNS)) {
  const { type, doc } = typed(f.path);
  if (!doc) throw new Error(`${f.path.join('.')}: напишите над функцией комментарий /** … */ — его увидит разработчик чужого сайта`);
  const input = inputOf(f.inputSchema);
  const modules = [f.meta.module ?? []].flat();
  const notes = [
    f.read ? 'Только читает.' : 'Меняет данные: повторяйте с тем же Idempotency-Key — второй раз не проведётся.',
    modules.length ? `Модуль: ${modules.map((m) => MODULE_LABELS[m]).join(', ')}.` : '',
    f.meta.perms ? `Нужно любое из прав: ${f.meta.perms.join(', ')}.` : '',
  ].filter(Boolean);
  paths[`/${f.path.join('/')}`] = {
    post: {
      tags: [f.path[0]],
      operationId: f.path.join('.'),
      summary: doc,
      description: notes.join(' '),
      ...(f.read ? {} : { parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }] }),
      ...(input ? { requestBody: { required: true, content: json(input) } } : {}),
      responses: { 200: { description: 'Готово', content: json(schemaOf(type)) }, default: error },
    },
  };
}

const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
const document = {
  openapi: '3.1.0',
  info: {
    title: 'Tillo API',
    version: '1',
    description:
      'Ядро Tillo для своего сайта или приложения. Все вызовы — POST с JSON. Ключ выдаёт владелец: «Настройки» → «API». Ключ держите на своём сервере, не в браузере: кто его видит, тот работает от имени вашего сотрудника. Деньги — целые сумы, время — ISO 8601. Предел — 300 вызовов в минуту на ключ. Тексты отказов написаны для сотрудника, в них бывают имена других клиентов: посетителю сайта показывайте свой текст по полю code. В версии v1 поля ответов только добавляются.',
  },
  servers: [{ url: '/api/v1' }],
  security: [{ key: [] }, { key: [], session: [] }],
  paths,
  components: {
    securitySchemes: {
      key: { type: 'http', scheme: 'bearer', description: 'Ключ бизнеса: tillo_…' },
      session: { type: 'apiKey', in: 'header', name: 'X-Tillo-Session', description: 'Вход сотрудника (функция session); без него — от имени сотрудника, на которого выдан ключ' },
    },
    parameters: { IdempotencyKey: { name: 'Idempotency-Key', in: 'header', schema: { type: 'string', minLength: 8, maxLength: 100 }, description: 'Случайная строка на каждое действие' } },
    schemas: sorted({ ...components, ApiError: { type: 'object', properties: { error: { type: 'string' }, code: { type: 'string' }, field: { type: 'string' } }, required: ['error'] } }),
  },
};
const text = JSON.stringify(document, null, 1) + '\n';

if (process.argv.includes('--check')) {
  if (readFileSync(OUT, 'utf8') !== text) {
    console.error('Функции API изменились, а описание — нет. Обновите: cd apps/hub && npm run openapi — и посмотрите в git diff, не сломается ли чужой сайт.');
    process.exit(1);
  }
} else {
  writeFileSync(OUT, text);
  console.log(`openapi.json: ${Object.keys(paths).length} функций, ${Object.keys(components).length} описаний, ${Math.round(text.length / 1024)} КБ`);
}
process.exit(0);
