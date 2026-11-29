import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { menuLink, publicMenu, resetMenuLink } from './cafe.menu.service.js';

/** Ссылка на QR-меню — у того, кто ведёт столы зала */
export const menuLinkRouter = Router();
menuLinkRouter.get('/menu-link', requirePerm('tables.manage', 'settings.manage'), asyncHandler(async (_req, res) => res.json(await menuLink())));
menuLinkRouter.post('/menu-link/reset', requirePerm('tables.manage', 'settings.manage'), asyncHandler(async (req, res) => res.json(await resetMenuLink(req.user!))));

/** Меню для гостя — без входа (/api/public/menu/<код>?t=<стол>) */
export const publicMenuRouter = Router();
publicMenuRouter.use(
  rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Слишком много запросов', code: 'RATE_LIMIT' } }),
);
publicMenuRouter.get(
  '/:token',
  asyncHandler(async (req, res) => {
    const t = Number(req.query.t);
    res.set('Cache-Control', 'public, max-age=60');
    res.json(await publicMenu(String(req.params.token), Number.isInteger(t) && t > 0 ? t : null));
  }),
);
