import type { FastifyRequest } from 'fastify';
import type { TLSSocket } from 'node:tls';

/**
 * Протокол запроса — как req.protocol у Express с trust proxy 1: свой TLS или первое значение X-Forwarded-Proto
 * (прокси Render). У Fastify request.protocol берёт последнее значение — поэтому своя функция.
 */
export function requestProtocol(req: FastifyRequest): string {
  const proto = (req.raw.socket as TLSSocket).encrypted ? 'https' : 'http';
  const h = req.headers['x-forwarded-proto'];
  const header = (Array.isArray(h) ? h.join(', ') : h) || proto;
  return header.split(',')[0].trim();
}

/** Внешний адрес сервера из запроса — как `${req.protocol}://${req.get('host')}` у Express */
export function requestOrigin(req: FastifyRequest): string {
  return `${requestProtocol(req)}://${req.headers.host}`;
}
