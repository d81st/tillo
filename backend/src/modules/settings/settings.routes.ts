import { Router } from 'express';
import { requireModule } from '../../core/modules.js';
import { HttpError, asyncHandler, parseBody } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { ratesRouter } from './settings.rates.routes.js';
import { businessSchema, modulesBodySchema, onboardingSchema } from './settings.schema.js';
import { getBusinessSettings, updateBusinessSettings, updateModules, completeOnboarding } from './settings.service.js';

export const settingsRouter = Router();

settingsRouter.use(authRequired);

// Тарифы и пакеты — часть модуля «Точки»
settingsRouter.use(['/rate-plans', '/packages'], requireModule('stations'));

// ---------- Профиль клуба ----------

settingsRouter.get(
  '/business',
  asyncHandler(async (_req, res) => {
    res.json(await getBusinessSettings());
  }),
);

settingsRouter.put(
  '/business',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      businessSchema,
      req.body,
    );
    res.json(await updateBusinessSettings(b, req.user!));
  }),
);

settingsRouter.use(ratesRouter);

settingsRouter.put(
  '/modules',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    const { modules } = parseBody(modulesBodySchema, req.body);
    res.json(await updateModules(modules, req.user!));
  }),
);

// Окно первого входа владельца: название клуба и модули

settingsRouter.post(
  '/onboarding',
  asyncHandler(async (req, res) => {
    if (req.user!.role !== 'owner') throw new HttpError(403, 'Первую настройку клуба делает владелец', 'FORBIDDEN');
    const b = parseBody(onboardingSchema, req.body);
    res.json(await completeOnboarding(b, req.user!));
  }),
);
