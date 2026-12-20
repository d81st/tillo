import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { isoDates } from '../lib/iso.js';
import { deviceSchema, policySchema } from './devices.schema.js';
import { createDevice, listDevices, newCode, renameDevice, revokeDevice, setPolicy } from './devices.service.js';

const id = z.number().int().positive();
const manage = fn.meta({ perms: ['settings.manage'], live: ['devices'] });

/**
 * Управление устройствами кассы (rpc.devices.*) — у того, кто ведёт настройки бизнеса. Подключение планшета по коду
 * и его экран входа — адреса `devices.routes.ts`: их зовёт само устройство, без входа сотрудника.
 */
export const devicesFns = {
  list: manage.route({ method: 'GET' }).handler(async () => isoDates(await listDevices())),
  create: manage.input(deviceSchema).handler(async ({ input, context }) => isoDates(await createDevice(input.name, context.user))),
  setPolicy: manage.input(policySchema).handler(async ({ input, context }) => isoDates(await setPolicy(input.devicesOnly, context.user))),
  rename: manage.input(deviceSchema.extend({ id })).handler(({ input, context }) => renameDevice(input.id, input.name, context.user)),
  newCode: manage.input(z.object({ id })).handler(async ({ input, context }) => isoDates(await newCode(input.id, context.user))),
  revoke: manage.input(z.object({ id })).handler(async ({ input, context }) => isoDates(await revokeDevice(input.id, context.user))),
};
