/**
 * Готовые документы .docx и ограничение частоты их сборки.
 *
 * Сборка документа — самая тяжёлая операция сервера (шаблон, таблицы, фото).
 * Документ зависит только от содержимого заключения (отпечаток `contentHash`)
 * и шаблона, поэтому неизменённое заключение отдаётся из памяти без сборки.
 * Новые сборки ограничены {@link RENDER_LIMIT} в минуту на сотрудника;
 * отдача из памяти в лимит не входит.
 */
import { tooManyRequests } from '../../common/errors/httpError.js';

/** Сборок документа в минуту на сотрудника. */
export const RENDER_LIMIT = 5;
export const RENDER_WINDOW_MS = 60_000;

/** Память под готовые документы: самые давние вытесняются. */
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
/** Сколько хранить готовый документ. */
const CACHE_TTL_MS = 2 * 60 * 60 * 1000;

interface Entry {
  buffer: Buffer;
  at: number;
}

/** Порядок вставки в Map — порядок давности (обращение переносит в конец). */
const cache = new Map<string, Entry>();
let cachedBytes = 0;
/** Одна и та же сборка, запрошенная дважды подряд (двойной клик), идёт один раз. */
const inFlight = new Map<string, Promise<Buffer>>();
/** Номер версии шаблона: новый шаблон — прежние документы не годятся. */
let templateGeneration = 0;

/** Время сборок по сотрудникам за последнюю минуту. */
const renders = new Map<string, number[]>();

function drop(key: string) {
  const entry = cache.get(key);
  if (!entry) return;
  cachedBytes -= entry.buffer.length;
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
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > CACHE_TTL_MS) {
    drop(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.buffer;
}

/** Ещё одна сборка для сотрудника или 429 с временем ожидания. */
function takeRender(actorId: string) {
  const now = Date.now();
  const recent = (renders.get(actorId) ?? []).filter(
    (t) => now - t < RENDER_WINDOW_MS,
  );
  if (recent.length >= RENDER_LIMIT) {
    const retryAfter = Math.max(
      1,
      Math.ceil(((recent[0] ?? now) + RENDER_WINDOW_MS - now) / 1000),
    );
    renders.set(actorId, recent);
    throw tooManyRequests(
      `Документ собирается слишком часто: не больше ${RENDER_LIMIT} раз в минуту. Подождите ${retryAfter} с.`,
      retryAfter,
    );
  }
  recent.push(now);
  renders.set(actorId, recent);
  if (renders.size > 1_000) {
    for (const [id, times] of renders) {
      if (times.every((t) => now - t >= RENDER_WINDOW_MS)) renders.delete(id);
    }
  }
}

export const documentCache = {
  /**
   * Готовый документ для этого содержимого или новая сборка (с проверкой
   * лимита). `cached` — документ отдан из памяти.
   */
  async getOrRender(
    reportId: string,
    contentHash: string,
    actorId: string,
    render: () => Promise<Buffer>,
  ): Promise<{ buffer: Buffer; cached: boolean }> {
    const key = `${reportId}:${contentHash}:${templateGeneration}`;
    const ready = lookup(key);
    if (ready) return { buffer: ready, cached: true };
    const pending = inFlight.get(key);
    if (pending) return { buffer: await pending, cached: true };

    takeRender(actorId);
    const job = render().then((buffer) => {
      remember(key, buffer);
      return buffer;
    });
    inFlight.set(key, job);
    try {
      return { buffer: await job, cached: false };
    } finally {
      inFlight.delete(key);
    }
  },

  /** Загружен новый шаблон: собранные по старому документы больше не отдаются. */
  invalidateAll() {
    templateGeneration += 1;
    cache.clear();
    cachedBytes = 0;
  },

  /** Только для тестов. */
  resetForTests() {
    cache.clear();
    cachedBytes = 0;
    inFlight.clear();
    renders.clear();
    templateGeneration = 0;
  },
};
