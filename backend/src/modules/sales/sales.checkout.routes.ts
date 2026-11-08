import { Router } from 'express';
import { asyncHandler, parseBody } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { createSchema } from './sales.checkout.schema.js';
import { checkout } from './sales.checkout.service.js';

export const checkoutRouter = Router();

checkoutRouter.post(
  '/',
  requirePerm('bar.sell', 'visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const b = parseBody(createSchema, req.body);
    const user = req.user!;
    res.status(201).json(await checkout(b, user));
  }),
);
