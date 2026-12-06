import crypto from 'node:crypto';
import type { RequestHandler } from 'express';
import { forbidden } from '../../../common/errors/httpError.js';
import { ACCESS_TOKEN_COOKIE, CSRF_TOKEN_COOKIE } from '../auth.service.js';

/** Methods that do not mutate state bypass CSRF verification. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Вход выдаёт первый CSRF-токен, поэтому сам его не требует. Продление и
 * выход проверяются как обычные запросы (клиент шлёт заголовок; без
 * access-токена проверка пропускается — см. ниже).
 */
const CSRF_EXEMPT_PATHS = new Set(['/login']);

/** Header carrying the double-submit CSRF token. */
const CSRF_HEADER = 'X-CSRF-Token';

/**
 * Constant-time string equality. Returns `false` when either value is
 * missing or the lengths differ, without leaking timing information for
 * equal-length comparisons.
 */
function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Double-submit cookie CSRF protection.
 *
 * Safe methods (GET, HEAD, OPTIONS) bypass the check. For every other
 * (state-changing) method the request is rejected with 403 when the
 * `csrf_token` cookie or the `X-CSRF-Token` header is missing, or when the
 * two values are not byte-equal.
 */
export const csrfMiddleware: RequestHandler = (req, _res, next) => {
  const method = req.method.toUpperCase();
  if (SAFE_METHODS.has(method)) {
    next();
    return;
  }

  if (CSRF_EXEMPT_PATHS.has(req.path)) {
    next();
    return;
  }

  const cookies = req.cookies as Record<string, string> | undefined;
  // Без access-токена запрос всё равно не пройдёт проверку входа (401), и
  // клиент продлит вход. CSRF защищает только запросы с действующим входом;
  // отвечать здесь 403 значило бы не дать клиенту продлить вход.
  if (!cookies?.[ACCESS_TOKEN_COOKIE]) {
    next();
    return;
  }

  const cookieToken = cookies[CSRF_TOKEN_COOKIE];
  const headerToken = req.get(CSRF_HEADER);

  if (
    !cookieToken ||
    !headerToken ||
    !timingSafeEqualStr(cookieToken, headerToken)
  ) {
    next(forbidden('CSRF token mismatch'));
    return;
  }

  next();
};
