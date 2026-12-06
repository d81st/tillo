import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import {
  ACCESS_TOKEN_COOKIE,
  CSRF_TOKEN_COOKIE,
} from '../../../src/modules/auth/auth.service.js';
import { csrfMiddleware } from '../../../src/modules/auth/middleware/csrf.js';

function runMiddleware(
  req: Partial<Request>,
): { next: ReturnType<typeof vi.fn>; error: unknown } {
  const next = vi.fn();
  csrfMiddleware(req as Request, {} as Response, next as NextFunction);
  return { next, error: next.mock.calls[0]?.[0] };
}

describe('csrfMiddleware', () => {
  it('allows POST /login without a CSRF token (auth bootstrap)', () => {
    const { next, error } = runMiddleware({
      method: 'POST',
      path: '/login',
      cookies: {},
    });

    expect(error).toBeUndefined();
    expect(next).toHaveBeenCalledWith();
  });

  it('rejects other mutating routes when the CSRF token is missing', () => {
    const { next, error } = runMiddleware({
      method: 'POST',
      path: '/reports',
      cookies: { [ACCESS_TOKEN_COOKIE]: 'jwt' },
      get: () => undefined,
    });

    expect(next).toHaveBeenCalledTimes(1);
    expect(error).toMatchObject({
      statusCode: 403,
      message: 'CSRF token mismatch',
    });
  });

  it('allows mutating routes when cookie and header tokens match', () => {
    const token = 'test-csrf-token';
    const { next, error } = runMiddleware({
      method: 'POST',
      path: '/reports',
      cookies: { [ACCESS_TOKEN_COOKIE]: 'jwt', [CSRF_TOKEN_COOKIE]: token },
      get: ((header: string) =>
        header === 'X-CSRF-Token' ? token : undefined) as Request['get'],
    });

    expect(error).toBeUndefined();
    expect(next).toHaveBeenCalledWith();
  });

  it('без входа пропускает запрос дальше: проверка входа ответит 401, клиент продлит вход', () => {
    const { next, error } = runMiddleware({
      method: 'PATCH',
      path: '/reports/x/autosave',
      cookies: {},
      get: () => undefined,
    });

    expect(error).toBeUndefined();
    expect(next).toHaveBeenCalledWith();
  });
});
