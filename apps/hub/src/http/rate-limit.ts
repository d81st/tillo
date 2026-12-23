import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Ограничение частоты для родных маршрутов Fastify — те же правила, что у express-rate-limit 7 с нашими настройками
 * (standardHeaders: 'draft-7', legacyHeaders: false): тот же счётчик (MemoryStore — своё окно у каждого адреса),
 * те же заголовки RateLimit-Policy, RateLimit и Retry-After, ответ 429 с тем же текстом.
 */

interface Client {
  totalHits: number;
  resetTime: Date;
}

/**
 * Счётчик в памяти — перенос MemoryStore из express-rate-limit 7 (MIT) без изменений в логике: у каждого адреса
 * своё окно с начала первого запроса; раз в окно клиенты без новых запросов убираются целиком (две карты вместо обхода).
 */
class MemoryStore {
  private previous = new Map<string, Client>();
  private current = new Map<string, Client>();

  constructor(private windowMs: number) {
    const timer = setInterval(() => {
      this.previous = this.current;
      this.current = new Map();
    }, windowMs);
    timer.unref?.();
  }

  increment(key: string): Client {
    const client = this.getClient(key);
    const now = Date.now();
    if (client.resetTime.getTime() <= now) this.resetClient(client, now);
    client.totalHits++;
    return client;
  }

  decrement(key: string): void {
    const client = this.getClient(key);
    if (client.totalHits > 0) client.totalHits--;
  }

  private resetClient(client: Client, now = Date.now()): Client {
    client.totalHits = 0;
    client.resetTime.setTime(now + this.windowMs);
    return client;
  }

  private getClient(key: string): Client {
    const cur = this.current.get(key);
    if (cur) return cur;
    let client = this.previous.get(key);
    if (client) this.previous.delete(key);
    else client = this.resetClient({ totalHits: 0, resetTime: new Date() });
    this.current.set(key, client);
    return client;
  }
}
export interface RateLimitOptions {
  windowMs: number;
  limit: number;
  message: Record<string, unknown>;
  /** Чей счётчик; обычно — адрес, с которого пришли */
  key?: (req: FastifyRequest) => string;
  /** Удачный ответ (< 400) не считается: кассиры клуба часто входят с одного адреса */
  skipSuccessfulRequests?: boolean;
  /** Неудачный ответ (≥ 400 или обрыв) не считается */
  skipFailedRequests?: boolean;
}

export type RateLimiter = (req: FastifyRequest, reply: FastifyReply) => Promise<void>;

/** Ответ «слишком часто»: обработчик маршрута не вызывается */
export class RateLimited extends Error {
  constructor(public body: Record<string, unknown>) {
    super('rate limited');
  }
}

const resetSeconds = (resetTime: Date | undefined, windowMs: number) =>
  resetTime ? Math.max(0, Math.ceil((resetTime.getTime() - Date.now()) / 1000)) : Math.ceil(windowMs / 1000);

export function rateLimit(o: RateLimitOptions): RateLimiter {
  const store = new MemoryStore(o.windowMs);
  return async (req, reply) => {
    // IP — как req.ip у Express с trust proxy 1: Fastify создан с тем же trustProxy (server.ts)
    const key = o.key ? o.key(req) : req.ip;
    const { totalHits, resetTime } = store.increment(key);
    const res = reply.raw;
    res.setHeader('RateLimit-Policy', `${o.limit};w=${Math.ceil(o.windowMs / 1000)}`);
    res.setHeader('RateLimit', `limit=${o.limit}, remaining=${Math.max(o.limit - totalHits, 0)}, reset=${resetSeconds(resetTime, o.windowMs)}`);
    if (o.skipFailedRequests || o.skipSuccessfulRequests) {
      let decremented = false;
      const decrement = () => {
        if (!decremented) {
          decremented = true;
          store.decrement(key);
        }
      };
      if (o.skipFailedRequests) {
        res.on('finish', () => res.statusCode >= 400 && decrement());
        res.on('close', () => !res.writableEnded && decrement());
        res.on('error', decrement);
      }
      if (o.skipSuccessfulRequests) res.on('finish', () => res.statusCode < 400 && decrement());
    }
    if (totalHits > o.limit) {
      res.setHeader('Retry-After', String(resetSeconds(resetTime, o.windowMs)));
      throw new RateLimited(o.message);
    }
  };
}
