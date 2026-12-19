import { DocError } from './documents.error.js';

/**
 * Готовые документы в памяти и предел частоты сборки. Сборка — тяжёлая операция сервера (распаковать шаблон, подставить
 * данные, запаковать), а документ зависит только от содержимого и шаблона: неизменённый отдаётся готовым. Новая сборка —
 * не чаще RENDER_LIMIT раз в минуту на сотрудника; отдача из памяти в предел не входит.
 */
export const RENDER_LIMIT = 5;
export const RENDER_WINDOW_MS = 60_000;
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
const CACHE_TTL_MS = 2 * 60 * 60 * 1000;

interface Entry {
  buffer: Buffer;
  at: number;
}

/** Порядок вставки в Map — порядок давности: обращение переносит в конец, вытесняются самые давние */
const cache = new Map<string, Entry>();
let cachedBytes = 0;
/** Одна и та же сборка, запрошенная дважды подряд (двойной нажим), идёт один раз */
const inFlight = new Map<string, Promise<Buffer>>();
const renders = new Map<string, number[]>();

function drop(key: string) {
  const e = cache.get(key);
  if (!e) return;
  cachedBytes -= e.buffer.length;
  cache.delete(key);
}

function remember(key: string, buffer: Buffer) {
  if (buffer.length > MAX_CACHE_BYTES) return;
  drop(key);
  cache.set(key, { buffer, at: Date.now() });
  cachedBytes += buffer.length;
  for (const oldest of cache.keys()) {
    if (cachedBytes <= MAX_CACHE_BYTES) break;
    drop(oldest);
  }
}

function lookup(key: string): Buffer | null {
  const e = cache.get(key);
  if (!e) return null;
  if (Date.now() - e.at > CACHE_TTL_MS) {
    drop(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, e);
  return e.buffer;
}

function takeRender(actor: string) {
  const now = Date.now();
  const recent = (renders.get(actor) ?? []).filter((t) => now - t < RENDER_WINDOW_MS);
  if (recent.length >= RENDER_LIMIT) {
    const wait = Math.max(1, Math.ceil(((recent[0] ?? now) + RENDER_WINDOW_MS - now) / 1000));
    renders.set(actor, recent);
    throw new DocError(`Документ собирается слишком часто: не больше ${RENDER_LIMIT} раз в минуту. Подождите ${wait} с`, 'RATE_LIMIT');
  }
  recent.push(now);
  renders.set(actor, recent);
  if (renders.size > 1_000) {
    for (const [id, times] of renders) if (times.every((t) => now - t >= RENDER_WINDOW_MS)) renders.delete(id);
  }
}

export const documentCache = {
  /** Готовый документ для этого ключа или новая сборка (с проверкой частоты) */
  async getOrRender(key: string, actor: string, render: () => Promise<Buffer>): Promise<{ buffer: Buffer; cached: boolean }> {
    const ready = lookup(key);
    if (ready) return { buffer: ready, cached: true };
    const pending = inFlight.get(key);
    if (pending) return { buffer: await pending, cached: true };
    takeRender(actor);
    const job = render().then((b) => {
      remember(key, b);
      return b;
    });
    inFlight.set(key, job);
    try {
      return { buffer: await job, cached: false };
    } finally {
      inFlight.delete(key);
    }
  },
  /** Загружен новый шаблон: собранное по старому больше не отдаём (ключ начинается с «бизнес:вид:») */
  invalidate(prefix: string) {
    for (const k of [...cache.keys()]) if (k.startsWith(prefix)) drop(k);
  },
  /** Только для тестов */
  reset() {
    cache.clear();
    cachedBytes = 0;
    inFlight.clear();
    renders.clear();
  },
};
