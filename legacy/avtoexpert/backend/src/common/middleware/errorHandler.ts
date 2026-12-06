import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { logger } from '../../shared/logger/logger.js';
import { HttpError } from '../errors/httpError.js';

/** Client errors raised by body-parser (`express.json`), e.g. malformed or oversized JSON. */
const BODY_PARSER_ERRORS: Record<string, string> = {
  'entity.parse.failed': 'invalid_json',
  'entity.too.large': 'payload_too_large',
};

function bodyParserError(
  error: unknown,
): { status: number; code: string } | null {
  if (error === null || typeof error !== 'object') return null;
  const { type, status } = error as { type?: unknown; status?: unknown };
  if (typeof type !== 'string' || typeof status !== 'number') return null;
  if (status < 400 || status >= 500) return null;
  return { status, code: BODY_PARSER_ERRORS[type] ?? 'bad_request' };
}

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof HttpError) {
    const details =
      error.details instanceof ZodError
        ? error.details.flatten()
        : error.details;

    if (
      details !== null &&
      typeof details === 'object' &&
      'retry_after_seconds' in details
    ) {
      const retryAfter = (details as { retry_after_seconds: unknown })
        .retry_after_seconds;
      if (typeof retryAfter === 'number' && Number.isFinite(retryAfter)) {
        res.setHeader('Retry-After', String(Math.ceil(retryAfter)));
      }
    }

    res.status(error.statusCode).json({
      error: error.message,
      ...(details && Object.keys(details as object).length > 0
        ? { details }
        : {}),
    });
    return;
  }

  const clientError = bodyParserError(error);
  if (clientError) {
    logger.warn('Rejected request body', {
      method: req.method,
      path: req.originalUrl,
      reason: clientError.code,
    });
    res.status(clientError.status).json({ error: clientError.code });
    return;
  }

  logger.error('Unhandled request error', error);
  res.status(500).json({ error: 'Internal server error' });
};
