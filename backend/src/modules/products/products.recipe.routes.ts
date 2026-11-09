import { Router } from 'express';
import { pool } from '../../db/pool.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { recipeSchema } from './products.recipe.schema.js';
import { getRecipe, saveRecipe } from './products.recipe.service.js';

/** Техкарта блюда: из каких продуктов склада оно готовится */
export const recipeRouter = Router();

recipeRouter.get(
  '/:id(\\d+)/recipe',
  requirePerm('bar.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    res.json(await getRecipe(pool, parseId(req.params.id)));
  }),
);

recipeRouter.put(
  '/:id(\\d+)/recipe',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await saveRecipe(id, parseBody(recipeSchema, req.body), req.user!.id));
  }),
);
