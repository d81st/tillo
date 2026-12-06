import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import type { CookieOptions, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import {
  badRequest,
  forbidden,
  notFound,
  unauthorized,
} from '../../common/errors/httpError.js';
import { env } from '../../config/env.js';
import { db } from '../../db/index.js';
import { creators } from '../../db/schema.js';
import {
  hashPassword,
  newPasswordProblem,
  verifyPassword,
} from './password.js';
import { sessionService } from './sessions.service.js';

// Pre-hashed dummy to prevent timing attacks on non-existent users
const DUMMY_HASH = '$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWX012';

// --- Token / cookie constants ---

/** Access JWT lifetime: 900 s (15 min) */
export const ACCESS_TOKEN_TTL_SECONDS = 900;
/** Refresh JWT lifetime: 604800 s (7 days) */
export const REFRESH_TOKEN_TTL_SECONDS = 604_800;
/** CSRF token entropy: 32 random bytes encoded as base64url */
const CSRF_TOKEN_BYTES = 32;

/** Cookie names used by the Auth_Token_Manager. */
export const ACCESS_TOKEN_COOKIE = 'access_token';
export const REFRESH_TOKEN_COOKIE = 'refresh_token';
export const CSRF_TOKEN_COOKIE = 'csrf_token';

/**
 * Refresh cookie уходит только на `/api/session/*` (продление и выход):
 * остальные запросы его не несут. Прежний путь `/api/refresh` стирается.
 */
export const REFRESH_TOKEN_COOKIE_PATH = '/api/session';
const LEGACY_REFRESH_COOKIE_PATH = '/api/refresh';

type Role = 'creator' | 'admin';

export interface IssueTokensOptions {
  creatorId: string;
  fullName: string;
  role: Role;
  /** Сеанс (таблица `sessions`) и поколение refresh-токена. */
  sessionId: string;
  generation: number;
}

export interface IssuedTokens {
  /** Access JWT, ttl ≤ 900 s. */
  accessJwt: string;
  /** Refresh JWT, ttl ≤ 604800 s. */
  refreshJwt: string;
  /** 32-byte base64url double-submit CSRF token. */
  csrfToken: string;
}

/** Claims embedded in the access JWT (consumed by authMiddleware). */
export interface TokenPayload {
  id: string;
  fullName: string;
  role: Role;
  sid: string;
}

/** Claims of the refresh JWT: whose session and which generation. */
export interface RefreshClaims {
  id: string;
  sid: string;
  gen: number;
}

const refreshClaimsSchema = z.object({
  id: z.uuid(),
  sid: z.uuid(),
  gen: z.number().int().positive(),
  type: z.literal('refresh'),
});

/**
 * Cookies carrying JWTs are `Secure` in every environment except
 * `development`, where TLS is typically absent.
 */
function useSecureCookies(): boolean {
  return env.NODE_ENV !== 'development';
}

/**
 * Shared cookie attributes enforcing HttpOnly + SameSite=Strict + Secure.
 * Callers override `httpOnly`, `path` and `maxAge` per cookie.
 */
function baseCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: useSecureCookies(),
    path: '/',
  };
}

export const authService = {
  /**
   * Verify credentials in constant time. Returns the creator profile on
   * success; token issuance is a separate concern (see {@link issueTokens}).
   */
  async login(login: string, password: string) {
    const [creator] = await db
      .select()
      .from(creators)
      .where(eq(creators.login, login))
      .limit(1);

    // Always run bcrypt.compare to prevent timing-based user enumeration
    const hashToCompare = creator?.passwordHash ?? DUMMY_HASH;
    const isValidPassword = await bcrypt.compare(password, hashToCompare);

    if (!creator || !isValidPassword) {
      throw unauthorized('Invalid login or password');
    }
    // После проверки пароля: посторонний не узнает, что такой логин есть.
    if (creator.disabledAt) {
      throw forbidden('Учётная запись отключена. Обратитесь к администратору');
    }

    return {
      id: creator.id,
      full_name: creator.fullName,
      role: creator.role,
      must_change_password: creator.mustChangePassword,
    };
  },

  /**
   * Смена своего пароля: нужен текущий. Остальные сеансы сотрудника
   * закрываются (кто знал старый пароль, выйдет), текущий остаётся.
   * Неверный текущий пароль — 400, а не 401: 401 означает «вход истёк».
   */
  async changePassword(
    creatorId: string,
    sessionId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const [creator] = await db
      .select()
      .from(creators)
      .where(eq(creators.id, creatorId))
      .limit(1);
    if (!creator) throw notFound('User not found');

    if (!(await verifyPassword(currentPassword, creator.passwordHash))) {
      throw badRequest('Текущий пароль указан неверно', {
        field: 'current_password',
      });
    }
    const problem =
      newPasswordProblem(newPassword, creator.login) ??
      ((await verifyPassword(newPassword, creator.passwordHash))
        ? 'Новый пароль совпадает со старым'
        : null);
    if (problem) throw badRequest(problem, { field: 'new_password' });

    await db
      .update(creators)
      .set({
        passwordHash: await hashPassword(newPassword),
        mustChangePassword: false,
        passwordChangedAt: new Date(),
      })
      .where(eq(creators.id, creatorId));
    const revoked = await sessionService.revokeOthersOf(
      creatorId,
      sessionId,
      'password',
    );
    sessionService.forgetCreator(creatorId);
    return { revoked };
  },

  /**
   * Issue an access JWT (≤900 s), a refresh JWT (≤604800 s) and a fresh
   * 32-byte base64url CSRF token. No JWT is ever returned in a response body
   * — these values are delivered to the client exclusively via cookies.
   */
  issueTokens(options: IssueTokensOptions): IssuedTokens {
    const payload: TokenPayload = {
      id: options.creatorId,
      fullName: options.fullName,
      role: options.role,
      sid: options.sessionId,
    };

    const accessJwt = jwt.sign(payload, env.JWT_SECRET, {
      algorithm: 'HS256',
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    });

    const refreshJwt = jwt.sign(
      {
        id: options.creatorId,
        sid: options.sessionId,
        gen: options.generation,
        type: 'refresh',
      },
      env.JWT_SECRET,
      {
        algorithm: 'HS256',
        expiresIn: REFRESH_TOKEN_TTL_SECONDS,
      },
    );

    const csrfToken = crypto
      .randomBytes(CSRF_TOKEN_BYTES)
      .toString('base64url');

    return { accessJwt, refreshJwt, csrfToken };
  },

  /**
   * Set the three auth cookies on the response:
   * - `access_token` HttpOnly, SameSite=Strict, path `/`
   * - `refresh_token` HttpOnly, SameSite=Strict, path `/api/refresh`
   * - `csrf_token` NOT HttpOnly (readable by the SPA), SameSite=Strict
   * All carry `Secure` unless NODE_ENV==='development'.
   */
  setAuthCookies(res: Response, tokens: IssuedTokens): void {
    res.cookie(ACCESS_TOKEN_COOKIE, tokens.accessJwt, {
      ...baseCookieOptions(),
      maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000,
    });

    res.cookie(REFRESH_TOKEN_COOKIE, tokens.refreshJwt, {
      ...baseCookieOptions(),
      path: REFRESH_TOKEN_COOKIE_PATH,
      maxAge: REFRESH_TOKEN_TTL_SECONDS * 1000,
    });
    // Токен прежнего формата (без сеанса) по старому пути больше не нужен.
    res.clearCookie(REFRESH_TOKEN_COOKIE, {
      ...baseCookieOptions(),
      path: LEGACY_REFRESH_COOKIE_PATH,
    });

    // CSRF token must be readable by client JS for the double-submit header.
    // Живёт столько же, сколько вход (refresh), а не 15 минут: иначе после
    // паузы в работе браузер стирал его, и сохранение получало 403, хотя
    // вход ещё можно было продлить. При каждом refresh токен заменяется.
    res.cookie(CSRF_TOKEN_COOKIE, tokens.csrfToken, {
      ...baseCookieOptions(),
      httpOnly: false,
      maxAge: REFRESH_TOKEN_TTL_SECONDS * 1000,
    });
  },

  /**
   * Clear all three auth cookies. Attributes (path, sameSite, secure) MUST
   * match those used when setting them so browsers actually remove them.
   */
  clearAuthCookies(res: Response): void {
    res.clearCookie(ACCESS_TOKEN_COOKIE, baseCookieOptions());

    res.clearCookie(REFRESH_TOKEN_COOKIE, {
      ...baseCookieOptions(),
      path: REFRESH_TOKEN_COOKIE_PATH,
    });

    res.clearCookie(CSRF_TOKEN_COOKIE, {
      ...baseCookieOptions(),
      httpOnly: false,
    });
  },

  /**
   * Verify a refresh JWT and return its claims (creator, session, generation).
   * Throws 401 when the token is missing, malformed, expired, not a
   * refresh-type token or issued before sessions existed (no `sid`).
   */
  verifyRefreshToken(
    token: string | undefined,
    options: { ignoreExpiration?: boolean } = {},
  ): RefreshClaims {
    if (!token) {
      throw unauthorized('Refresh token is required');
    }
    try {
      const claims = refreshClaimsSchema.parse(
        jwt.verify(token, env.JWT_SECRET, {
          algorithms: ['HS256'],
          ignoreExpiration: options.ignoreExpiration ?? false,
        }),
      );
      return { id: claims.id, sid: claims.sid, gen: claims.gen };
    } catch {
      throw unauthorized('Invalid refresh token');
    }
  },

  async getCurrentUser(creatorId: string) {
    const [creator] = await db
      .select({
        id: creators.id,
        login: creators.login,
        fullName: creators.fullName,
        role: creators.role,
        mustChangePassword: creators.mustChangePassword,
        disabledAt: creators.disabledAt,
      })
      .from(creators)
      .where(eq(creators.id, creatorId))
      .limit(1);

    if (!creator || creator.disabledAt) {
      throw notFound('User not found');
    }

    return {
      id: creator.id,
      login: creator.login,
      full_name: creator.fullName,
      role: creator.role,
      must_change_password: creator.mustChangePassword,
    };
  },
};
