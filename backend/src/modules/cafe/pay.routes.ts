import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { assertPerm, requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { requireOpenShift } from '../../lib/shift.js';
import { settle, settlementSchema } from '../../lib/settlement.js';
import { getSettings } from '../../lib/settings.js';
import { discountFromPercent } from '../sessions/billing.js';
import { lockOrder, one } from './orders.model.js';
import { serviceFor, servicePct } from './settings.routes.js';

export const payRouter = Router();

/**
 * Оплата заказа (счёт): позиции без отменённых → продажа (sales + sale_items) со списанием склада,
 * скидка с правом и лимитом, оплата через общий расчёт (наличные / карта / в долг / частями).
 */
payRouter.post(
  '/orders/:id(\\d+)/pay',
  requirePerm('orders.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      z.object({
        settlement: settlementSchema.default({ payments: [] }),
        payRest: z.enum(['cash', 'card']).optional(),
        discount: z
          .object({ amount: z.number().int().min(0).optional(), percent: z.number().int().min(0).max(100).optional(), reason: z.string().trim().max(200).default('') })
          .optional(),
      }),
      req.body,
      'Укажите способ оплаты',
    );
    const user = req.user!;
    const out = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const order = await lockOrder(client, id);
      const items = await client.query<{ id: number; product_id: number; name: string; price: number; qty: number; status: string }>(
        `SELECT id, product_id, name, price, qty, status FROM cafe_order_items WHERE order_id = $1 AND status <> 'cancelled' ORDER BY id`,
        [id],
      );
      if (!items.rows.length) throw new HttpError(400, 'В заказе нет позиций — отмените его', 'EMPTY');
      const notSent = items.rows.filter((i) => i.status === 'new');
      if (notSent.length) throw new HttpError(409, `Не отправлено на кухню: ${notSent.map((i) => i.name).join(', ')}. Отправьте или уберите`, 'NOT_SENT');
      const gross = items.rows.reduce((s, i) => s + i.price * i.qty, 0);
      // Скидка: с правом, в пределах лимита сотрудника и с причиной
      let discount = 0;
      if (b.discount && (b.discount.amount || b.discount.percent)) {
        assertPerm(user, 'discount.apply', 'Нет права на скидку');
        discount = b.discount.percent ? discountFromPercent(gross, b.discount.percent) : Math.min(gross, b.discount.amount ?? 0);
        // Точно, без округления: при лимите 10% скидка 10,4% уже не проходит
        if (discount * 100 > gross * user.discountLimitPct) {
          throw new HttpError(403, `Скидка больше вашего лимита (${user.discountLimitPct}%)`, 'DISCOUNT_LIMIT', 'discount');
        }
        if (b.discount.reason.length < 2) throw new HttpError(400, 'Укажите причину скидки', 'VALIDATION', 'reason');
      }
      // Обслуживание — процент заведения к счёту за столом (с собой — без него), от суммы после скидки
      const pct = order.table_id ? await servicePct(client) : 0;
      const service = serviceFor(gross - discount, pct);
      const due = gross - discount + service;
      const settings = await getSettings(client);
      // Склад: продают только то, что есть
      const prods = await client.query<{ id: number; name: string; cost_price: number; track_stock: boolean; stock_qty: number }>(
        'SELECT id, name, cost_price, track_stock, stock_qty FROM products WHERE id = ANY($1::int[]) FOR UPDATE',
        [[...new Set(items.rows.map((i) => i.product_id))]],
      );
      const byId = new Map(prods.rows.map((p) => [p.id, p]));
      const need = new Map<number, number>();
      for (const i of items.rows) need.set(i.product_id, (need.get(i.product_id) ?? 0) + i.qty);
      for (const [pid, qty] of need) {
        const p = byId.get(pid)!;
        if (p.track_stock && p.stock_qty < qty) {
          throw new HttpError(409, `«${p.name}»: ${settings.separateWarehouse ? 'на баре' : 'в наличии'} только ${p.stock_qty}`, 'OUT_OF_STOCK');
        }
      }
      const sale = await client.query<{ id: number }>(
        `INSERT INTO sales (created_by, payment_method, total, note, shift_id, order_id) VALUES ($1, NULL, $2, $3, $4, $5) RETURNING id`,
        [user.id, due, [discount ? `Скидка ${discount}: ${b.discount?.reason ?? ''}` : '', service ? `Обслуживание ${pct}%: ${service}` : ''].filter(Boolean).join('; '), shift.id, id],
      );
      const saleId = sale.rows[0].id;
      // Скидка распределяется по позициям пропорционально — отчёты по блюдам видят реальную выручку
      let left = discount;
      for (const [k, i] of items.rows.entries()) {
        const amount = i.price * i.qty;
        const cut = k === items.rows.length - 1 ? left : Math.floor((discount * amount) / Math.max(1, gross));
        left -= cut;
        const p = byId.get(i.product_id)!;
        await client.query(
          `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [saleId, i.product_id, i.name, i.price, i.qty, amount - cut, p.cost_price],
        );
        if (p.track_stock) {
          await client.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2', [i.qty, p.id]);
          await client.query(
            `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by) VALUES ($1, $2, 'sale', $3, $4, $5)`,
            [p.id, -i.qty, saleId, p.cost_price, user.id],
          );
        }
      }
      // «Остальное — наличными / картой»: дополняет части оплаты до суммы к оплате
      let settlement = b.settlement;
      if (b.payRest && due > 0) {
        const parts = settlement.payments.reduce((s, p) => s + p.amount, 0);
        if (due - parts > 0) settlement = { ...settlement, payments: [...settlement.payments, { method: b.payRest, amount: due - parts }] };
      }
      const r = await settle(client, { due, settlement, source: 'sale', saleId, user, shiftId: shift.id, debtReason: 'Кафе' });
      await client.query('UPDATE sales SET payment_method = $1, customer_id = $2 WHERE id = $3', [r.label, r.customerId, saleId]);
      await client.query(
        `UPDATE cafe_order_items SET status = 'served', served_at = COALESCE(served_at, now()) WHERE order_id = $1 AND status IN ('sent', 'cooking', 'ready')`,
        [id],
      );
      await client.query(
        `UPDATE cafe_orders SET status = 'paid', closed_at = now(), closed_by = $1, total = $2, sale_id = $3, discount_amount = $5, service_amount = $6 WHERE id = $4`,
        [user.id, due, saleId, id, discount, service],
      );
      if (discount) await audit(client, user.id, 'cafe.discount', 'cafe_order', id, null, { gross, discount }, b.discount?.reason ?? '');
      return { saleId, due, discount, service, paymentMethod: r.label, debtAmount: r.debtAmount };
    });
    res.json({ ...(await one(pool, id)), ...out });
  }),
);
