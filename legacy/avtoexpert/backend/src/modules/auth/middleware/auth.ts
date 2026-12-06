import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { forbidden, unauthorized } from '../../../common/errors/httpError.js';
import { env } from '../../../config/env.js';
import { ACCESS_TOKEN_COOKIE } from '../auth.service.js';
import { sessionService } from '../sessions.service.js';

export interface AuthRequest extends Request {
  creator?: {
    id: string;
    fullName: string;
    role: string;
  };
  /** Сеанс, к которому привязан access-токен (таблица `sessions`). */
  sessionId?: string;
}

/** Shape of a verified access-token payload. Refresh tokens carry `type: 'refresh'` and are rejected here. */
const accessClaimsSchema = z
  .object({
    id: z.uuid(),
    fullName: z.string().min(1),
    role: z.enum(['creator', 'admin']),
    sid: z.uuid(),
    type: z.string().optional(),
  })
  .refine((claims) => claims.type !== 'refresh');

/** Ответ на любой запрос, пока сотрудник не сменил временный пароль. */
export const PASSWORD_CHANGE_REQUIRED = 'password_change_required';

async function authenticate(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
  allowPendingPassword: boolean,
) {
  const token = req.cookies?.[ACCESS_TOKEN_COOKIE];

  if (!token) {
    res.status(401).json({ error: 'Token is required' });
    return;
  }

  let claims: z.infer<typeof accessClaimsSchema>;
  try {
    const parsed = accessClaimsSchema.safeParse(
      jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }),
    );
    if (!parsed.success) {
      res.status(401).json({ error: 'Invalid token' });
      return;
    }
    claims = parsed.data;
  } catch {
    res.status(401).json({ error: 'Invalid token' });
    return;
  }

  const account = await sessionService.account(claims.sid, claims.id);
  if (!account) {
    res.status(401).json({ error: 'Session ended' });
    return;
  }
  if (account.mustChangePassword && !allowPendingPassword) {
    res.status(403).json({ error: PASSWORD_CHANGE_REQUIRED });
    return;
  }

  // Имя и роль — из базы: снятие прав администратора действует сразу.
  req.creator = {
    id: claims.id,
    fullName: account.fullName,
    role: account.role,
  };
  req.sessionId = claims.sid;
  next();
}

/**
 * Проверяет access-токен, что его сеанс не закрыт («Выйти», «Завершить
 * сеанс» на другом устройстве, администратор) и сотрудник не отключён:
 * закрытие действует сразу. С временным паролем — 403
 * {@link PASSWORD_CHANGE_REQUIRED}.
 */
export const authMiddleware = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => authenticate(req, res, next, false);

/** Как {@link authMiddleware}, но пускает с временным паролем (профиль, смена пароля). */
export const authMiddlewareAllowPendingPassword = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => authenticate(req, res, next, true);

/** Authenticated creator for a route guarded by `authMiddleware`. */
export function requireCreator(req: AuthRequest) {
  if (!req.creator) {
    throw unauthorized('Authentication required');
  }
  return req.creator;
}

/** Сеанс запроса, прошедшего `authMiddleware`. */
export function requireSession(req: AuthRequest) {
  if (!req.sessionId) {
    throw unauthorized('Authentication required');
  }
  return req.sessionId;
}

/**
 * Заключения и экспертов создаёт и меняет только работник: администратор —
 * контролёр, он смотрит и скачивает (решение владельца).
 */
export const workerOnly = (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
) => {
  if (req.creator?.role === 'admin') {
    next(
      forbidden(
        'Администратор только просматривает и скачивает заключения, изменять их может работник',
      ),
    );
    return;
  }
  next();
};

export const adminMiddleware = (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
) => {
  if (req.creator?.role !== 'admin') {
    next(forbidden('Admin access required'));
    return;
  }
  next();
};
