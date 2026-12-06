import type { Response } from 'express';
import jwt from 'jsonwebtoken';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/config/env.js', () => ({
  env: { JWT_SECRET: 'unit-test-secret-at-least-32-characters-long!!', NODE_ENV: 'test' },
}));

// Сеансы и учётные записи хранятся в базе; здесь — закрытые id в `ended`,
// роль и флаг временного пароля — в `account`.
const ended = new Set<string>();
const account = { fullName: 'Taev Z.K.', role: 'creator' as 'creator' | 'admin', mustChangePassword: false };
vi.mock('../../../src/modules/auth/sessions.service.js', () => ({
  sessionService: {
    account: vi.fn(async (sid: string) => (ended.has(sid) ? null : { ...account })),
  },
}));

import { env } from '../../../src/config/env.js';
import {
  type AuthRequest,
  authMiddleware,
  authMiddlewareAllowPendingPassword,
  workerOnly,
} from '../../../src/modules/auth/middleware/auth.js';
import { authService } from '../../../src/modules/auth/auth.service.js';

const creator = {
  creatorId: '5fc8a701-5680-414e-b917-03458893ec5b',
  fullName: 'Taev Z.K.',
  role: 'creator' as const,
  sessionId: '0b7e1d1c-6a39-4a8e-9a43-2f5f3c1b9e11',
  generation: 1,
};

async function run(cookie: string | undefined, middleware = authMiddleware) {
  const req = { cookies: cookie ? { access_token: cookie } : {} } as AuthRequest;
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = { status } as unknown as Response;
  const next = vi.fn();
  await middleware(req, res, next);
  return { req, next, status, json };
}

describe('authMiddleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ended.clear();
    account.role = 'creator';
    account.mustChangePassword = false;
  });

  it('accepts a freshly issued access token', async () => {
    const { accessJwt } = authService.issueTokens(creator);
    const { req, next, status } = await run(accessJwt);
    expect(next).toHaveBeenCalledTimes(1);
    expect(status).not.toHaveBeenCalled();
    expect(req.creator).toEqual({ id: creator.creatorId, fullName: creator.fullName, role: 'creator' });
    expect(req.sessionId).toBe(creator.sessionId);
  });

  it('rejects a refresh token presented as an access token', async () => {
    const { refreshJwt } = authService.issueTokens(creator);
    const { next, status } = await run(refreshJwt);
    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(401);
  });

  it('rejects a validly signed token with a malformed payload', async () => {
    const token = jwt.sign({ id: 'not-a-uuid', role: 'root' }, env.JWT_SECRET);
    const { next, status } = await run(token);
    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(401);
  });

  it('rejects a missing or tampered token', async () => {
    expect((await run(undefined)).status).toHaveBeenCalledWith(401);
    const { accessJwt } = authService.issueTokens(creator);
    expect((await run(`${accessJwt}x`)).status).toHaveBeenCalledWith(401);
  });

  it('rejects a token whose session was ended (logout, another device, admin)', async () => {
    const { accessJwt } = authService.issueTokens(creator);
    ended.add(creator.sessionId);
    const { next, status } = await run(accessJwt);
    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(401);
  });

  it('rejects an access token issued before sessions (no sid)', async () => {
    const legacy = jwt.sign(
      { id: creator.creatorId, fullName: creator.fullName, role: 'creator' },
      env.JWT_SECRET,
    );
    expect((await run(legacy)).status).toHaveBeenCalledWith(401);
  });

  it('takes the role from the database, not from the token', async () => {
    const { accessJwt } = authService.issueTokens({ ...creator, role: 'admin' });
    const { req, next } = await run(accessJwt);
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.creator?.role).toBe('creator');
  });

  it('blocks everything but the password page until a temporary password is changed', async () => {
    account.mustChangePassword = true;
    const { accessJwt } = authService.issueTokens(creator);
    const blocked = await run(accessJwt);
    expect(blocked.next).not.toHaveBeenCalled();
    expect(blocked.status).toHaveBeenCalledWith(403);
    expect(blocked.json).toHaveBeenCalledWith({ error: 'password_change_required' });

    const allowed = await run(accessJwt, authMiddlewareAllowPendingPassword);
    expect(allowed.next).toHaveBeenCalledTimes(1);
  });
});

describe('workerOnly', () => {
  const call = (role: 'creator' | 'admin') => {
    const req = { creator: { id: creator.creatorId, fullName: 'X', role } } as AuthRequest;
    const next = vi.fn();
    workerOnly(req, {} as Response, next);
    return next;
  };

  it('lets a worker change reports', () => {
    expect(call('creator')).toHaveBeenCalledWith();
  });

  it('refuses an administrator with 403: admins only view and download', () => {
    const next = call('admin');
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0]?.[0]).toMatchObject({ statusCode: 403 });
  });
});
