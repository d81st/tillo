import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { isoDates } from '../lib/iso.js';
import { trustAdjustSchema, trustConfigSchema } from './trust.schema.js';
import { adjustTrust, customerTrust, saveTrustSettings, trustOverview, trustSettings } from './trust.service.js';

const id = z.object({ id: z.number().int().positive() });
const debts = fn.meta({ module: 'debts', live: ['trust'] });
const seeTrust = debts.meta({ perms: ['debts.manage', 'reports.view', 'settings.manage'] }).route({ method: 'GET' });

/** Баллы доверия (rpc.trust.*) — часть модуля «Долги»: настройки — владельцу и администратору, поправка — тому, кто ведёт долги */
export const trustFns = {
  settings: debts
    .meta({ perms: ['settings.manage', 'reports.view'] })
    .route({ method: 'GET' })
    .handler(({ context }) => trustSettings(context.user)),
  saveSettings: debts
    .meta({ perms: ['settings.manage'] })
    .input(trustConfigSchema)
    .handler(({ input, context }) => saveTrustSettings(input, context.user)),
  overview: seeTrust.handler(async ({ context }) => isoDates(await trustOverview(context.user))),
  customer: seeTrust.input(id).handler(async ({ input, context }) => isoDates(await customerTrust(input.id, context.user))),
  adjust: debts
    .meta({ perms: ['debts.manage'] })
    .input(trustAdjustSchema.extend({ id: z.number().int().positive() }))
    .handler(async ({ input: { id: customerId, ...d }, context }) => isoDates(await adjustTrust(customerId, d, context.user))),
};
