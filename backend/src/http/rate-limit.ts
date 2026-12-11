import { MemoryStore } from 'express-rate-limit';
import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Ограничение частоты для родных маршрутов Fastify — те же правила, что у express-rate-limit 7 с нашими настройками
 * (standardHeaders: 'draft-7', legacyHeaders: false): тот же счётчик (MemoryStore — своё окно у каждого адреса),
 * те же заголовки RateLimit-Policy, RateLimit и Retry-After, ответ 429 с тем же текстом.
 */
export interface RateLimitOptions {
  windowMs: number;
  limit: number;
  message: Record<string, unknown>;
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
  const store = new MemoryStore();
  store.init({ windowMs: o.windowMs } as Parameters<MemoryStore['init']>[0]);
  return async (req, reply) => {
    // IP — как req.ip у Express с trust proxy 1: Fastify создан с тем же trustProxy (server.ts)
    const key = req.ip;
    const { totalHits, resetTime } = await store.increment(key);
    const res = reply.raw;
    res.setHeader('RateLimit-Policy', `${o.limit};w=${Math.ceil(o.windowMs / 1000)}`);
    res.setHeader('RateLimit', `limit=${o.limit}, remaining=${Math.max(o.limit - totalHits, 0)}, reset=${resetSeconds(resetTime, o.windowMs)}`);
    if (o.skipFailedRequests || o.skipSuccessfulRequests) {
      let decremented = false;
      const decrement = () => {
        if (!decremented) {
          decremented = true;
          void store.decrement(key);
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
