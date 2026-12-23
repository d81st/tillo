import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { isManager } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errors.js';
import { isoDates } from '../lib/iso.js';
import { createKeySchema, keyIdSchema } from './api.schema.js';
import { createKey, listKeys, revokeKey } from './api.service.js';

const manage = fn.meta({
  live: ['api'],
  guard: (u) => {
    if (!isManager(u)) throw new HttpError(403, 'Ключами управляет владелец или администратор', 'FORBIDDEN');
  },
});

/** Ключи API своего бизнеса (rpc.api.*); сами вызовы по ключу — http/public-api.ts */
export const apiKeysFns = {
  list: manage.route({ method: 'GET' }).input(z.object({}).optional()).handler(async ({ context }) => isoDates(await listKeys(context.user))),
  create: manage.meta({ secretOutput: true }).input(createKeySchema).handler(({ input, context }) => createKey(input, context.user)),
  revoke: manage.input(keyIdSchema).handler(({ input, context }) => revokeKey(input.id, context.user)),
};
