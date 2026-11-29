import { Router } from 'express';
import { authRequired } from '../../middleware/auth.js';
import { asyncHandler } from '../../middleware/errors.js';
import { search } from './search.service.js';

/** Быстрый поиск из шапки. Только чтение, только свой клуб (RLS) */
export const searchRouter = Router();
searchRouter.use(authRequired);

searchRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await search(typeof req.query.q === 'string' ? req.query.q : '', req.user!));
  }),
);
