import type { AuthUser } from './auth';

export type { AuthUser, UserRole } from './auth';

/**
 * Body of a successful `POST /api/login` response.
 *
 * The access JWT is delivered only in an HttpOnly cookie, so the response body is the bare profile — there is no `token`
 * field on the wire. We model the response as `AuthUser` directly to keep a
 * single source of truth for the profile shape.
 */
export type LoginResponse = AuthUser;
