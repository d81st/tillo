import type { NativeRoutes } from '../../http/native.js';
import { HttpError, parseBody } from '../../middleware/errors.js';
import { ratesRoutes } from './settings.rates.routes.js';
import { businessSchema, modulesBodySchema, onboardingSchema } from './settings.schema.js';
import { getBusinessSettings, updateBusinessSettings, updateModules, completeOnboarding } from './settings.service.js';

/** Настройки бизнеса: профиль, модули, первая настройка, тарифы и пакеты точек. Родные маршруты Fastify. */
export const settingsRoutes: NativeRoutes = (r) => {
  const manage = { perms: ['settings.manage' as const] };

  // ---------- Профиль клуба ----------
  r.get('/business', {}, async () => getBusinessSettings());
  r.put('/business', manage, async (req) => updateBusinessSettings(parseBody(businessSchema, req.body), req.user!));

  // Тарифы и пакеты — часть модуля «Точки»
  ratesRoutes(r);

  r.put('/modules', manage, async (req) => updateModules(parseBody(modulesBodySchema, req.body).modules, req.user!));

  // Окно первого входа владельца: название клуба и модули
  r.post('/onboarding', {}, async (req) => {
    if (req.user!.role !== 'owner') throw new HttpError(403, 'Первую настройку клуба делает владелец', 'FORBIDDEN');
    return completeOnboarding(parseBody(onboardingSchema, req.body), req.user!);
  });
};
