import { monitorEventLoopDelay } from 'node:perf_hooks';

/**
 * Замеры сервера (учебник, глава 31; «сначала замер, потом оптимизация», как perf в Linux). Только в памяти процесса:
 * после выкатки начинаются заново. Без данных бизнесов: имя функции или адреса, время, код ответа; у запросов
 * к базе — текст запроса без параметров (значения в нём — $1, $2).
 */

/** Сколько последних замеров функции держим для медианы и 95-го процентиля */
const SAMPLES = 256;
/** Медленный запрос к базе — от стольких мс; держим самые долгие по сумме */
const SLOW_SQL_MS = 150;
const SLOW_SQL_KEEP = 40;
/** Строк замеров не больше: функций и адресов у сервера несколько сотен, остальное сводится в одну строку */
const MAX_KEYS = 1000;
/** Медленный ответ — в журнал предупреждением (видно в журнале Render без разбора всех строк) */
export const SLOW_REQUEST_MS = 3000;

interface Calls {
  count: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  samples: number[];
  next: number;
}

const since = Date.now();
const calls = new Map<string, Calls>();
const slowSql = new Map<string, { count: number; totalMs: number; maxMs: number; lastAt: number }>();
const poolWait = { count: 0, totalMs: 0, maxMs: 0, over50: 0 };
const LOOP_STEP_MS = 20;
const loop = monitorEventLoopDelay({ resolution: LOOP_STEP_MS });
loop.enable();

/** Имя для замера: номера в пути — «:id», чтобы /cafe/orders/12 и /cafe/orders/13 были одной строкой */
export const callKey = (method: string, path: string) => `${method} ${path.replace(/\/\d+(?=\/|$)/g, '/:id')}`;

/** Ответ на запрос: сколько шёл и чем кончился */
export function recordRequest(key: string, ms: number, status: number): void {
  // Несуществующие адреса (сканеры ботов перебирают /api/что-угодно) — одной строкой, иначе строк без конца
  if (!calls.has(key) && (status === 404 || calls.size >= MAX_KEYS)) key = status === 404 ? 'нет такого адреса (404)' : 'прочее';
  let c = calls.get(key);
  if (!c) calls.set(key, (c = { count: 0, errors: 0, totalMs: 0, maxMs: 0, samples: [], next: 0 }));
  c.count++;
  if (status >= 500) c.errors++;
  c.totalMs += ms;
  if (ms > c.maxMs) c.maxMs = ms;
  if (c.samples.length < SAMPLES) c.samples.push(ms);
  else c.samples[c.next] = ms;
  c.next = (c.next + 1) % SAMPLES;
}

/** Запрос к базе: долгий — в список медленных (текст без параметров, пробелы сжаты) */
export function recordQuery(text: unknown, ms: number): void {
  if (ms < SLOW_SQL_MS) return;
  const sql = (typeof text === 'string' ? text : typeof (text as { text?: unknown })?.text === 'string' ? (text as { text: string }).text : '?')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
  const s = slowSql.get(sql) ?? { count: 0, totalMs: 0, maxMs: 0, lastAt: 0 };
  s.count++;
  s.totalMs += ms;
  s.maxMs = Math.max(s.maxMs, ms);
  s.lastAt = Date.now();
  slowSql.set(sql, s);
  if (slowSql.size > SLOW_SQL_KEEP) {
    // Вытесняем запрос с наименьшим общим временем: в списке остаётся то, что сильнее всего тормозит
    let min: string | null = null;
    for (const [k, v] of slowSql) if (!min || v.totalMs < slowSql.get(min)!.totalMs) min = k;
    slowSql.delete(min!);
  }
}

/** Ожидание свободного соединения с базой: растёт — соединений (их 8) не хватает */
export function recordPoolWait(ms: number): void {
  poolWait.count++;
  poolWait.totalMs += ms;
  poolWait.maxMs = Math.max(poolWait.maxMs, ms);
  if (ms > 50) poolWait.over50++;
}

const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0);
const round = (n: number) => Math.round(n * 10) / 10;
const lag = (ns: number) => round(Math.max(0, ns / 1e6 - LOOP_STEP_MS));

/** Сводка для панели администратора системы */
export function metricsSnapshot() {
  const rows = [...calls.entries()].map(([key, c]) => {
    const s = [...c.samples].sort((a, b) => a - b);
    return { key, count: c.count, errors: c.errors, avgMs: round(c.totalMs / c.count), p50Ms: round(pct(s, 0.5)), p95Ms: round(pct(s, 0.95)), maxMs: round(c.maxMs), totalMs: Math.round(c.totalMs) };
  });
  rows.sort((a, b) => b.totalMs - a.totalMs);
  const mem = process.memoryUsage();
  return {
    since: new Date(since).toISOString(),
    uptimeSec: Math.round((Date.now() - since) / 1000),
    requests: rows.reduce((a, r) => a + r.count, 0),
    calls: rows,
    slowQueries: [...slowSql.entries()]
      .map(([sql, v]) => ({ sql, count: v.count, avgMs: Math.round(v.totalMs / v.count), maxMs: Math.round(v.maxMs), lastAt: new Date(v.lastAt).toISOString() }))
      .sort((a, b) => b.avgMs * b.count - a.avgMs * a.count),
    poolWait: { count: poolWait.count, avgMs: poolWait.count ? round(poolWait.totalMs / poolWait.count) : 0, maxMs: Math.round(poolWait.maxMs), over50: poolWait.over50 },
    // Задержка цикла событий: процессор занят — растёт; у здорового сервера — единицы мс
    // Node пишет в замер весь шаг таймера (20 мс) вместе с задержкой — вычитаем шаг, остаётся сама задержка
    eventLoop: { p50Ms: lag(loop.percentile(50)), p99Ms: lag(loop.percentile(99)), maxMs: lag(loop.max) },
    memory: { rssMb: Math.round(mem.rss / 1048576), heapMb: Math.round(mem.heapUsed / 1048576) },
  };
}
