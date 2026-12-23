import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { pool } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { can, type AuthUser } from '../../middleware/auth.js';
import { isoDates } from '../lib/iso.js';
import { ownerHandsOff } from './products.model.js';
import { setProductOptionsSchema, productSchema } from './products.catalog.schema.js';
import { listProducts, seesProductCost, setProductOptions, topProducts, createProduct, updateProduct, removeProduct } from './products.catalog.service.js';
import { moveStockSchema } from './products.stock.schema.js';
import { moveStock, productMoves } from './products.stock.service.js';
import { createReceiptSchema } from './products.supply.schema.js';
import { createReceipt, listReceipts } from './products.supply.service.js';
import { receiveOrderSchema, supplierOrderSchema } from './products.orders.schema.js';
import { cancelSupplierOrder, createSupplierOrder, listSupplierOrders, receiveSupplierOrder } from './products.orders.service.js';
import { listExpiring } from './products.batches.js';
import { recipeSchema } from './products.recipe.schema.js';
import { getRecipe, saveRecipe } from './products.recipe.service.js';
import { countItemSchema, startCountSchema } from './products.count.schema.js';
import { cancelCount, finishCount, getCount, listCounts, setCountItem, startCount } from './products.count.service.js';

const num = z.number().int().positive();
const id = z.object({ id: num });
const bar = fn.meta({ module: 'bar', live: ['products'] });
const read = bar.route({ method: 'GET' });
const manage = bar.meta({ perms: ['bar.manage'] });
/** Товар двигают кассир (право продавать) и администратор; владелец смотрит движение в истории и журнале */
const hands = bar.meta({ perms: ['bar.sell', 'bar.manage'], guard: ownerHandsOff });
const handsManage = bar.meta({ perms: ['bar.manage'], guard: ownerHandsOff });
const sees = read.meta({ perms: ['bar.sell', 'bar.manage', 'reports.view'] });
const counts = read.meta({ perms: ['bar.sell', 'bar.manage'] });
/** Оплата поставщику — это расход: нужно право на расходы и включённый модуль */
const paysSupplier = (user: AuthUser) => can(user, 'expenses.manage') && user.modules.includes('expenses');

/** Товары бара (rpc.products.*): справочник, склад, приход от поставщика, техкарты блюд и ревизии */
export const productsFns = {
  /** Список товаров: без права управлять баром — только активные */
  list: read.handler(async ({ context }) => isoDates(await listProducts(context.user))),
  /** Быстрый POS: закреплённые + самые продаваемые за 7 дней */
  top: read.input(z.object({ limit: z.number().int().min(1).max(24).default(8) })).handler(async ({ input, context }) => isoDates(await topProducts(input.limit, seesProductCost(context.user)))),
  /** Новый или правка: есть id — правка */
  save: manage.input(productSchema.extend({ id: num.optional() })).handler(async ({ input: { id: productId, ...d }, context }) => {
    if (!productId) return createProduct(d, context.user.id);
    await updateProduct(productId, d, context.user.id);
    return { id: productId };
  }),
  /** Убрать товар: был в продажах — скрывается, история остаётся */
  remove: manage.input(id).handler(({ input }) => removeProduct(input.id)),
  /**
   * Варианты и добавки блюда (кафе): список целиком заменяет прежний.
   * «Один из группы» (размер, мясо) — гость выбирает ровно один; «Добавка» — по желанию, можно несколько.
   */
  setOptions: manage.input(setProductOptionsSchema.extend({ id: num })).handler(({ input: { id: productId, ...d }, context }) => setProductOptions(productId, d, context.user.id)),
  /** Техкарта блюда: из каких продуктов склада оно готовится; пустой список убирает техкарту */
  recipe: read
    .meta({ perms: ['bar.manage', 'reports.view'] })
    .input(id)
    .handler(({ input }) => getRecipe(pool, input.id)),
  /** Сохранить рецепт блюда */
  saveRecipe: manage.input(recipeSchema.extend({ id: num })).handler(({ input: { id: productId, ...d }, context }) => saveRecipe(productId, d, context.user.id)),
  /**
   * Движение товара. Отдельный склад выключен — всё на баре. Включён: приход — на склад, «В бар» переносит со склада
   * на бар, «На склад» — обратно; списание и инвентаризация — там, где указано. Больше, чем есть, не выдать и не списать.
   */
  moveStock: hands.input(moveStockSchema.extend({ id: num })).handler(({ input: { id: productId, ...d }, context }) => {
    if (d.kind !== 'inventory' && d.qty <= 0) throw new HttpError(400, 'Количество должно быть больше нуля', 'VALIDATION', 'qty');
    if (d.kind === 'writeoff' && d.comment.length < 2) throw new HttpError(400, 'Укажите причину списания', 'VALIDATION', 'comment');
    return moveStock(productId, d, context.user.id);
  }),
  /** Движения товара: приход, продажи, списания */
  moves: read
    .meta({ perms: ['bar.sell', 'bar.manage'] })
    .input(id)
    .handler(async ({ input }) => isoDates(await productMoves(input.id))),
  /**
   * Приход товара документом: поставщик и позиции с количеством и закупочной ценой. Остаток растёт (при отдельном
   * складе — на складе), закупочная цена обновляется. Оплатили поставщику сразу — расход «Закупка».
   */
  receipts: {
    /** Приход от поставщика */
    create: hands
      .meta({ live: ['products', 'suppliers', 'expenses'], invalid: 'Проверьте позиции прихода' })
      .input(createReceiptSchema)
      .handler(({ input, context }) => {
        if (input.paidMethod && !paysSupplier(context.user)) {
          throw new HttpError(403, 'Оплату поставщику проводит сотрудник с правом на расходы. Сохраните приход без оплаты.', 'FORBIDDEN', 'paidMethod');
        }
        if (new Set(input.items.map((i) => i.productId)).size !== input.items.length) {
          throw new HttpError(400, 'Товар указан дважды — сложите количество в одну строку', 'VALIDATION', 'items');
        }
        return createReceipt(input, context.user);
      }),
    /** Последние приходы: поставщик, сумма, позиции */
    list: read
      .meta({ perms: ['bar.sell', 'bar.manage'] })
      .handler(async () => isoDates(await listReceipts())),
  },
  /** Партии со сроком годности: что скоро истекает */
  batches: sees.input(z.object({ days: z.number().int().min(1).max(365).default(30) })).handler(async ({ input }) => isoDates(await listExpiring(input.days))),
  /** Заказы поставщику: заказать заранее, принять как приход */
  supplierOrders: {
    /** Заказы поставщикам */
    list: sees.handler(async () => isoDates(await listSupplierOrders())),
    /** Новый заказ поставщику */
    create: manage.input(supplierOrderSchema).handler(({ input, context }) => createSupplierOrder(input, context.user)),
    /** Отменить заказ поставщику */
    cancel: manage.input(id).handler(({ input }) => cancelSupplierOrder(input.id)),
    /** Принять заказ: товар приходит на склад */
    receive: hands
      .meta({ live: ['products', 'suppliers', 'expenses'] })
      .input(receiveOrderSchema.extend({ id: num }))
      .handler(({ input: { id: orderId, ...d }, context }) => {
        if (d.paidMethod && !paysSupplier(context.user)) {
          throw new HttpError(403, 'Оплату поставщику проводит сотрудник с правом на расходы. Примите заказ без оплаты.', 'FORBIDDEN', 'paidMethod');
        }
        return receiveSupplierOrder(orderId, d, context.user);
      }),
  },
  /**
   * Ревизия склада: считает кассир (право продавать) или администратор, проводит — администратор.
   * Владелец товар не двигает: смотрит ревизии и их итог, но не начинает и не проводит.
   */
  counts: {
    /** Ревизии склада */
    list: counts.handler(async () => isoDates(await listCounts())),
    /** Начать ревизию */
    start: hands.input(startCountSchema).handler(({ input, context }) => startCount(input, context.user.id)),
    /** Ревизия: что посчитано и расхождения */
    get: counts.input(id).handler(async ({ input }) => isoDates(await getCount(input.id))),
    /** Записать, сколько товара насчитали */
    setItem: hands
      .input(countItemSchema.extend({ id: num, productId: num }))
      .handler(({ input: { id: countId, productId, ...d }, context }) => setCountItem(countId, productId, d, context.user.id)),
    /** Закончить ревизию: посчитанные товары получат новый остаток, непосчитанные не меняются */
    finish: handsManage.input(id).handler(({ input, context }) => finishCount(input.id, context.user.id)),
    /** Отменить ревизию без изменений */
    cancel: handsManage.input(id).handler(({ input, context }) => cancelCount(input.id, context.user.id)),
  },
};
