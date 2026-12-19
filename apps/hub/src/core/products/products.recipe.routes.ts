import type { FastifyRequest } from 'fastify';
import type { NativeRouter } from '../../http/native.js';
import { pool } from '../../db/pool.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { recipeSchema } from './products.recipe.schema.js';
import { getRecipe, saveRecipe } from './products.recipe.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** Техкарта блюда: из каких продуктов склада оно готовится */
export function recipeRoutes(r: NativeRouter) {
  r.get('/:id(^\\d+$)/recipe', { perms: ['bar.manage', 'reports.view'] }, async (req) => getRecipe(pool, id(req)));
  r.put('/:id(^\\d+$)/recipe', { perms: ['bar.manage'] }, async (req) => saveRecipe(id(req), parseBody(recipeSchema, req.body), req.user!.id));
}
