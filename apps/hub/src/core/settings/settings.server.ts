import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { HttpError } from '../../middleware/errors.js';
import { isoDates } from '../lib/iso.js';
import { planSchema, packageSchema } from './settings.rates.schema.js';
import { listRatePlans, createRatePlan, updateRatePlan, removeRatePlan, listPackages, createPackage, updatePackage, removePackage } from './settings.rates.service.js';
import { businessSchema, modulesBodySchema, onboardingSchema } from './settings.schema.js';
import { getBusinessSettings, updateBusinessSettings, updateModules, completeOnboarding, setOwnerWorks } from './settings.service.js';

const id = z.number().int().positive();
const settings = fn.meta({ live: ['settings'] });
const manage = settings.meta({ perms: ['settings.manage'] });
/** Тарифы и пакеты — часть модуля «Точки»: смотрят все на кассе, меняет тот, кто ведёт точки */
const rates = settings.meta({ module: 'stations' });
const ratesManage = rates.meta({ perms: ['stations.manage'] });

/** Настройки бизнеса (rpc.settings.*): профиль, модули, первая настройка, тарифы и пакеты точек */
export const settingsFns = {
  business: settings.route({ method: 'GET' }).handler(async () => isoDates(await getBusinessSettings())),
  saveBusiness: manage.input(businessSchema).handler(({ input, context }) => updateBusinessSettings(input, context.user)),
  /** «Я сам работаю за кассой»: владельцу — права администратора в придачу к своим. Решает только он сам */
  ownerWorks: settings
    .meta({
      guard: (u) => {
        if (u.role !== 'owner') throw new HttpError(403, 'Работать ли за кассой самому, решает владелец', 'FORBIDDEN');
      },
    })
    .input(z.object({ on: z.boolean() }))
    .handler(({ input, context }) => setOwnerWorks(input.on, context.user)),
  saveModules: manage.input(modulesBodySchema).handler(({ input, context }) => updateModules(input.modules, context.user)),
  /** Окно первого входа владельца: название клуба и модули */
  onboarding: settings
    .meta({
      guard: (u) => {
        if (u.role !== 'owner') throw new HttpError(403, 'Первую настройку клуба делает владелец', 'FORBIDDEN');
      },
    })
    .input(onboardingSchema)
    .handler(({ input, context }) => completeOnboarding(input, context.user)),
  ratePlans: {
    /** Тарифы по времени и дням */
    list: rates.route({ method: 'GET' }).handler(async () => isoDates(await listRatePlans())),
    /** Новый или правка: есть id — правка */
    save: ratesManage
      .input(planSchema.and(z.object({ id: id.optional() })))
      .handler(async ({ input: { id: planId, ...d }, context }) => {
        if (!planId) return createRatePlan(d, context.user.id);
        await updateRatePlan(planId, d, context.user.id);
        return { id: planId };
      }),
    /** Использованный тариф выключается, а не удаляется */
    remove: ratesManage.input(z.object({ id })).handler(({ input, context }) => removeRatePlan(input.id, context.user.id)),
  },
  packages: {
    /** Пакеты времени */
    list: rates
      .route({ method: 'GET' })
      .input(z.object({ active: z.boolean().default(false) }))
      .handler(async ({ input }) => isoDates(await listPackages(input.active))),
    /** Создать пакет времени (без id) или изменить */
    save: ratesManage
      .input(packageSchema.and(z.object({ id: id.optional() })))
      .handler(async ({ input: { id: packageId, ...d }, context }) => {
        if (!packageId) return createPackage(d, context.user.id);
        await updatePackage(packageId, d, context.user.id);
        return { id: packageId };
      }),
    /** Использованный пакет выключается, а не удаляется */
    remove: ratesManage.input(z.object({ id })).handler(({ input, context }) => removePackage(input.id, context.user.id)),
  },
};
