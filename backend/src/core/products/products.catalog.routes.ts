import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { setProductOptionsSchema, productSchema } from './products.catalog.schema.js';
import { listProducts, setProductOptions, topProducts, createProduct, updateProduct, removeProduct } from './products.catalog.service.js';

export const catalogRouter = Router();

// Список товаров: без права управлять баром — только активные

catalogRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listProducts(req.user!));
  }),
);

/**
 * Варианты и добавки блюда (кафе): список целиком заменяет прежний.
 * «Один из группы» (размер, мясо) — гость выбирает ровно один; «Добавка» — по желанию, можно несколько.
 */

catalogRouter.put(
  '/:id(\\d+)/options',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      setProductOptionsSchema,
      req.body,
    );
    res.json(await setProductOptions(id, b, req.user!.id));
  }),
);

// Быстрый POS: закреплённые + самые продаваемые за 7 дней

catalogRouter.get(
  '/top',
  asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit ?? 8) || 8, 1), 24);
    res.json(await topProducts(limit));
  }),
);

catalogRouter.post(
  '/',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(productSchema, req.body);
    res.status(201).json(await createProduct(d, req.user!.id));
  }),
);

catalogRouter.put(
  '/:id(\\d+)',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(productSchema, req.body);
    res.json(await updateProduct(id, d, req.user!.id));
  }),
);

catalogRouter.delete(
  '/:id(\\d+)',
  requirePerm('bar.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await removeProduct(id));
  }),
);
