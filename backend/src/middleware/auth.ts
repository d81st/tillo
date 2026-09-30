import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { HttpError } from './errors.js';
import { query } from '../db/pool.js';
import { effectivePermissions, type Permission, type Role } from '../lib/permissions.js';

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  role: Role;
  permissions: Permission[];
  discountLimitPct: number;
  writeoffLimit: number;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(user: { id: number; username: string; role: Role }): string {
  return jwt.sign({ sub: user.id, username: user.username, role: user.role }, config.jwtSecret, {
    expiresIn: config.accessTtl,
  } as jwt.SignOptions);
}

interface UserRow {
  id: number;
  username: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  permissions: Record<string, boolean> | null;
  discount_limit_pct: number;
  writeoff_limit: string;
}

export async function loadAuthUser(id: number): Promise<AuthUser | null> {
  const { rows } = await query<UserRow>(
    `SELECT id, username, full_name, role, is_active, permissions, discount_limit_pct, writeoff_limit
     FROM users WHERE id = $1`,
    [id],
  );
  const r = rows[0];
  if (!r || !r.is_active) return null;
  return {
    id: r.id,
    username: r.username,
    fullName: r.full_name,
    role: r.role,
    permissions: effectivePermissions(r.role, r.permissions),
    discountLimitPct: r.role === 'owner' ? 100 : r.discount_limit_pct,
    writeoffLimit: r.role === 'owner' ? Number.MAX_SAFE_INTEGER : Number(r.writeoff_limit),
  };
}

export function authRequired(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    next(new HttpError(401, 'Требуется авторизация', 'AUTH_REQUIRED'));
    return;
  }
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
  } catch {
    next(new HttpError(401, 'Сессия истекла, войдите заново', 'TOKEN_EXPIRED'));
    return;
  }
  // Свежие роль, права и статус из базы: заблокированный работник теряет доступ сразу
  const id = Number(payload.sub);
  loadAuthUser(id)
    .then((user) => {
      if (!user) {
        next(new HttpError(401, 'Аккаунт не найден или заблокирован', 'AUTH_REQUIRED'));
        return;
      }
      req.user = user;
      // «Последняя активность» — не чаще раза в минуту, без ожидания
      query(
        `UPDATE users SET last_seen_at = now()
         WHERE id = $1 AND (last_seen_at IS NULL OR last_seen_at < now() - interval '1 minute')`,
        [id],
      ).catch(() => {});
      next();
    })
    .catch(next);
}

export function can(user: AuthUser | undefined, perm: Permission): boolean {
  return !!user && user.permissions.includes(perm);
}

/** Требует хотя бы одно из прав */
export function requirePerm(...perms: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (perms.some((p) => can(req.user, p))) {
      next();
      return;
    }
    next(new HttpError(403, 'Недостаточно прав для этого действия', 'FORBIDDEN'));
  };
}

export function assertPerm(user: AuthUser | undefined, perm: Permission, message?: string) {
  if (!can(user, perm)) throw new HttpError(403, message ?? 'Недостаточно прав для этого действия', 'FORBIDDEN');
}

export function isManager(user: AuthUser | undefined): boolean {
  return !!user && (user.role === 'owner' || user.role === 'admin');
}
