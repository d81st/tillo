import type { NativeRouter, NativeRoutes } from '../../http/native.js';
import { rateLimit } from '../../http/rate-limit.js';
import { menuLink, publicMenu, resetMenuLink } from './cafe.menu.service.js';

/** Ссылка на QR-меню — у того, кто ведёт столы зала */
export function menuLinkRoutes(r: NativeRouter) {
  r.get('/menu-link', { perms: ['tables.manage', 'settings.manage'] }, async () => menuLink());
  r.post('/menu-link/reset', { perms: ['tables.manage', 'settings.manage'] }, async (req) => resetMenuLink(req.user!));
}

const menuLimiter = rateLimit({ windowMs: 60_000, limit: 60, message: { error: 'Слишком много запросов', code: 'RATE_LIMIT' } });

/** Меню для гостя — без входа (/api/public/menu/<код>?t=<стол>) */
export const publicMenuRoutes: NativeRoutes = (r) => {
  r.get('/:token', { open: true, rateLimit: menuLimiter }, async (req, reply) => {
    const t = Number((req.query as Record<string, unknown>).t);
    reply.header('Cache-Control', 'public, max-age=60');
    return publicMenu(String((req.params as { token: string }).token), Number.isInteger(t) && t > 0 ? t : null);
  });
};
