import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { config } from '../config.js';
import { recordPoolWait, recordQuery } from '../core/metrics/index.js';

/**
 * Контекст клуба для запросов к базе.
 *
 * Изоляцию клубов держит сама база (RLS, миграция 006): роль приложения видит только строки,
 * у которых business_id совпадает с настройкой соединения app.business_id. Эту настройку ставит только
 * сервер — из проверенного токена входа (withBusinessContext) — и никогда не берёт из запроса.
 * Системный режим (asSystem: app.bypass = on) включается явно и точечно: вход, обновление
 * токена, действия суперадмина. Вне контекста соединение не видит ни одного клуба.
 */
type DbMode = { businessId: number | null; userId: number | null; bypass: boolean };

interface DbContext extends DbMode {
  client: pg.PoolClient | null;
  released: boolean;
  /** Идёт транзакция: соединение отдавать нельзя */
  inTx: boolean;
  /** Контекст, внутри которого открыт этот */
  outer: DbContext | undefined;
  /**
   * Очередь запросов соединения. Код часто запускает запросы параллельно (Promise.all), а соединение
   * у запроса клуба одно: pg и так выполняет их по одному, но предупреждает, что в pg@9 это перестанет
   * работать. Очередь делает тот же порядок явным
   */
  tail: Promise<unknown>;
}

/** Запрос в соединение контекста — после предыдущего, в порядке вызова */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function serialQuery(ctx: DbContext, args: any[]): Promise<unknown> {
  const client = ctx.client!;
  if (args[0] === 'BEGIN') ctx.inTx = true;
  const run = () => timed(args, () => (client.query as (...a: unknown[]) => Promise<unknown>)(...args));
  const result = ctx.tail.then(run, run);
  ctx.tail = result.catch(() => undefined);
  if (args[0] === 'COMMIT' || args[0] === 'ROLLBACK') ctx.tail = ctx.tail.then(() => void (ctx.inTx = false));
  return result;
}

/** Запрос к базе с замером: долгие попадают в список медленных (панель администратора системы, core/metrics) */
async function timed<T>(args: unknown[], run: () => Promise<T>): Promise<T> {
  const t0 = performance.now();
  try {
    return await run();
  } finally {
    recordQuery(args[0], performance.now() - t0);
  }
}

const storage = new AsyncLocalStorage<DbContext>();
const NO_BUSINESS: DbMode = { businessId: null, userId: null, bypass: false };

class ContextPool extends pg.Pool {
  /** Запрос идёт в соединение текущего контекста; вне контекста — «без клуба» */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(...args: any[]): any {
    const ctx = storage.getStore();
    if (ctx?.client && !ctx.released) return serialQuery(ctx, args);
    const mode = ctx ?? NO_BUSINESS;
    return checkout(mode).then(async (client) => {
      try {
        return await timed(args, () => (client.query as (...a: unknown[]) => Promise<unknown>)(...args));
      } finally {
        client.release();
      }
    });
  }

  /** withTx внутри запроса берёт то же соединение (release у него ничего не делает) */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  connect(...args: any[]): any {
    if (args.length) throw new Error('pool.connect(callback) не поддерживается');
    const ctx = storage.getStore();
    if (ctx?.client && !ctx.released) return Promise.resolve(borrowed(ctx));
    return checkout(ctx ?? NO_BUSINESS);
  }

  /** Закрывает и остальные пулы: остановка сервера, скрипты, тесты */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  end(...args: any[]): any {
    if (args.length) throw new Error('pool.end(callback) не поддерживается');
    return Promise.all([(pg.Pool.prototype.end as () => Promise<void>).call(this), systemPool.end(), nestedPool.end()]).then(() => undefined);
  }
}

const poolOptions = {
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  // Лучше понятная ошибка, чем вечное ожидание свободного соединения
  connectionTimeoutMillis: 15_000,
  // Соединение с базой дорогое (TLS и вход через пул Supabase — сотни миллисекунд), а экраны опрашивают сервер
  // раз в 15–60 секунд. По умолчанию pg закрывает соединение после 10 секунд простоя — и почти каждый опрос
  // открывал его заново: пульт при входе грузился 1–1,7 с вместо 50–100 мс. Держим соединения 5 минут
  idleTimeoutMillis: 300_000,
  keepAlive: true,
};

/** Рабочие запросы клубов */
export const pool = new ContextPool({ ...poolOptions, max: 8 });

/**
 * Системный режим — отдельный маленький пул: его соединения всегда в режиме bypass
 * (не переключаются туда-обратно), а вложенный asSystem внутри запроса клуба
 * не ждёт соединения из того же пула, что держит сам запрос.
 */
// Через него идёт проверка входа на каждом запросе: при открытии экрана — пачка запросов сразу
const systemPool = new pg.Pool({ ...poolOptions, max: 5 });

/**
 * Бизнес внутри бизнеса: владелец смотрит сводку всех своих точек, держа соединение текущей. Из общего пула восемь таких
 * владельцев ждали бы друг друга; здесь соединение берут последним и ничего больше не ждут
 */
const nestedPool = new pg.Pool({ ...poolOptions, max: 3 });

for (const p of [pool, systemPool, nestedPool]) {
  p.on('error', (err) => {
    console.error('Unexpected PG pool error', err);
    void import('../core/alerts/index.js').then((a) => a.reportFailure('соединение с базой', err));
  });
}

/** Какой клуб и режим сейчас выставлены на соединении — чтобы не повторять set_config */
const prepared = new WeakMap<pg.PoolClient, string>();

async function checkout(mode: DbMode, nested = false): Promise<pg.PoolClient> {
  const waitStart = performance.now();
  const client = mode.bypass ? await systemPool.connect() : nested ? await nestedPool.connect() : await (pg.Pool.prototype.connect as () => Promise<pg.PoolClient>).call(pool);
  recordPoolWait(performance.now() - waitStart);
  const key = `${mode.businessId ?? ''}|${mode.userId ?? ''}|${mode.bypass ? 'on' : 'off'}`;
  if (prepared.get(client) !== key) {
    try {
      // app.user_id — кто действует: его записывают триггеры журнала долгов
      await client.query(
        `SELECT set_config('app.business_id', $1, false), set_config('app.user_id', $2, false), set_config('app.bypass', $3, false)`,
        [mode.businessId === null ? '' : String(mode.businessId), mode.userId === null ? '' : String(mode.userId), mode.bypass ? 'on' : 'off'],
      );
      prepared.set(client, key);
    } catch (err) {
      client.release(err instanceof Error ? err : true);
      throw err;
    }
  }
  return client;
}

/** Обёртка над соединением контекста: release не возвращает его в пул раньше времени, запросы — в общую очередь */
function borrowed(ctx: DbContext): pg.PoolClient {
  return new Proxy(ctx.client!, {
    get(target, prop) {
      if (prop === 'release') return () => {};
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (prop === 'query') return (...args: any[]) => serialQuery(ctx, args);
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

async function runIn<T>(mode: DbMode, fn: () => Promise<T>): Promise<T> {
  const outer = storage.getStore();
  const client = await checkout(mode, !!outer?.client && !outer.released);
  const ctx: DbContext = { ...mode, client, released: false, inTx: false, outer: outer?.released ? undefined : outer, tail: Promise.resolve() };
  try {
    return await storage.run(ctx, fn);
  } finally {
    ctx.released = true;
    ctx.client?.release();
  }
}

/**
 * Долгая работа без базы посреди запроса (подсчёт хеша пароля — на слабом сервере полсекунды): соединения на это время возвращаются в
 * пул, а потом берутся снова. Иначе пять человек на входе держат все системные соединения, и сайт ждёт, пока им посчитают пароли
 * (учебник, глава 69). Внутри транзакции соединение не отдать — работа идёт как есть.
 */
export async function withoutConnection<T>(work: () => Promise<T>): Promise<T> {
  const held: DbContext[] = [];
  for (let c = storage.getStore(); c; c = c.outer) if (c.client && !c.released) held.push(c);
  await Promise.all(held.map((c) => c.tail));
  if (!held.length || held.some((c) => c.inTx)) return work();
  for (const c of held) {
    c.client!.release();
    c.client = null;
  }
  try {
    return await work();
  } finally {
    // Сначала наружное: внутреннее, взяв своё, ничего больше не ждёт
    for (const c of held.reverse()) c.client = await checkout(c, !!c.outer);
  }
}

/** Выполнить fn от имени клуба (и сотрудника): все запросы видят только данные этого клуба */
export function withBusinessContext<T>(businessId: number | null, fn: () => Promise<T>, userId: number | null = null): Promise<T> {
  return runIn({ businessId, userId, bypass: false }, fn);
}

/**
 * Системный режим — только для входа, токенов и действий суперадмина.
 * Уже в нём — то же соединение, а не второе: иначе пять одновременных входов держат по одному, ждут по второму, и сервер встаёт для
 * всех на 15 секунд — через этот пул проверяется каждый запрос (учебник, глава 68).
 */
export function asSystem<T>(fn: () => Promise<T>): Promise<T> {
  const ctx = storage.getStore();
  if (ctx?.bypass && ctx.client && !ctx.released) return fn();
  return runIn({ businessId: null, userId: null, bypass: true }, fn);
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<pg.QueryResult<T>> {
  return pool.query(text, params) as Promise<pg.QueryResult<T>>;
}
