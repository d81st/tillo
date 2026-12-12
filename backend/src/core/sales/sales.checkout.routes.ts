import type { NativeRouter } from '../../http/native.js';
import { parseBody } from '../../middleware/errors.js';
import { createSchema } from './sales.checkout.schema.js';
import { checkout } from './sales.checkout.service.js';

export function checkoutRoutes(r: NativeRouter) {
  r.post('/', { perms: ['bar.sell', 'visits.manage', 'visits.own'] }, async (req, reply) => {
    const out = await checkout(parseBody(createSchema, req.body), req.user!);
    reply.code(201);
    return out;
  });
}
