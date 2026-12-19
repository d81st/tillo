import type { FastifyRequest } from 'fastify';
import type { NativeRouter, RouteOptions } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { setProductOptionsSchema, productSchema } from './products.catalog.schema.js';
import { listProducts, setProductOptions, topProducts, createProduct, updateProduct, removeProduct } from './products.catalog.service.js';

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);
const MANAGE: RouteOptions = { perms: ['bar.manage'] };

export function catalogRoutes(r: NativeRouter) {
  // Список товаров: без права управлять баром — только активные
  r.get('/', {}, async (req) => listProducts(req.user!));
  /**
   * Варианты и добавки блюда (кафе): список целиком заменяет прежний.
   * «Один из группы» (размер, мясо) — гость выбирает ровно один; «Добавка» — по желанию, можно несколько.
   */
  r.put('/:id(^\\d+$)/options', MANAGE, async (req) => setProductOptions(id(req), parseBody(setProductOptionsSchema, req.body), req.user!.id));
  // Быстрый POS: закреплённые + самые продаваемые за 7 дней
  r.get('/top', {}, async (req) => {
    const q = req.query as Record<string, unknown>;
    return topProducts(Math.min(Math.max(Number(q.limit ?? 8) || 8, 1), 24));
  });
  r.post('/', MANAGE, async (req, reply) => {
    const out = await createProduct(parseBody(productSchema, req.body), req.user!.id);
    reply.code(201);
    return out;
  });
  r.put('/:id(^\\d+$)', MANAGE, async (req) => updateProduct(id(req), parseBody(productSchema, req.body), req.user!.id));
  r.delete('/:id(^\\d+$)', MANAGE, async (req) => removeProduct(id(req)));
}
