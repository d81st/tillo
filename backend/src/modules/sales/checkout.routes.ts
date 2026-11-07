import { Router } from 'express';
import { z } from 'zod';
import { HttpError, asyncHandler, parseBody } from '../../middleware/errors.js';
import { assertPerm, can, requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { requireOpenShift } from '../../lib/shift.js';
import { settle, settlementSchema } from '../../lib/settlement.js';
import { getSettings } from '../../lib/settings.js';
import { lineAmount, qtyText } from '../products/routes.js';

export const checkoutRouter = Router();

const createSchema = z
  .object({
    items: z
      // qty — штуки (до 99) или граммы для товара на вес (до 100 кг)
      .array(z.object({ productId: z.number().int(), qty: z.number().int().min(1).max(100_000) }))
      .min(1, 'Корзина пуста'),
    // Либо оплата сразу (settlement), либо привязка к активной сессии (оплатят при закрытии)
    sessionId: z.number().int().optional(),
    // Салон: товар в чек визита — оплатят вместе с услугами
    visitId: z.number().int().optional(),
    settlement: settlementSchema.optional(),
    paymentMethod: z.enum(['cash', 'card', 'transfer']).optional(), // совместимость со старым клиентом
    note: z.string().max(300).optional().default(''),
  })
  .refine((d) => !!(d.sessionId || d.visitId) !== !!(d.settlement || d.paymentMethod) && !(d.sessionId && d.visitId), {
    message: 'Выберите оплату или точку (что-то одно)',
    path: ['sessionId'],
  });

checkoutRouter.post(
  '/',
  requirePerm('bar.sell', 'visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const b = parseBody(createSchema, req.body);
    const user = req.user!;
    // Без визита — обычная продажа бара; в чек визита — администратор салона или мастер в свой визит
    if (!b.visitId) assertPerm(user, 'bar.sell', 'Недостаточно прав для этого действия');

    const out = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      if (b.sessionId) {
        const s = await client.query(`SELECT 1 FROM sessions WHERE id = $1 AND status = 'active' FOR UPDATE`, [b.sessionId]);
        if (!s.rowCount) throw new HttpError(400, 'На этой точке нет активной сессии', 'NOT_ACTIVE');
      }
      if (b.visitId) {
        if (!user.modules.includes('salon')) throw new HttpError(403, 'Модуль «Салон» выключен', 'MODULE_OFF');
        const v = await client.query<{ master_id: number | null }>(
          `SELECT master_id FROM visits WHERE id = $1 AND status IN ('booked', 'waiting', 'in_service', 'finished') FOR UPDATE`,
          [b.visitId],
        );
        if (!v.rowCount) throw new HttpError(400, 'Визит уже оплачен или отменён', 'NOT_ACTIVE');
        if (!can(user, 'visits.manage') && !can(user, 'bar.sell') && v.rows[0].master_id !== user.id) {
          throw new HttpError(403, 'Можно добавлять товары только в свой визит', 'FORBIDDEN');
        }
      }
      const settings = await getSettings(client);

      // Цены и себестоимость — из базы (работник не может подменить цену); строки блокируются для склада
      const qtyById = new Map<number, number>();
      for (const it of b.items) qtyById.set(it.productId, (qtyById.get(it.productId) ?? 0) + it.qty);
      const prods = await client.query<{
        id: number; name: string; price: number; cost_price: number; is_active: boolean;
        track_stock: boolean; stock_qty: number; low_stock_threshold: number; by_weight: boolean;
      }>(
        `SELECT id, name, price, cost_price, is_active, track_stock, stock_qty, low_stock_threshold, by_weight
         FROM products WHERE id = ANY($1::int[]) FOR UPDATE`,
        [[...qtyById.keys()]],
      );
      const byId = new Map(prods.rows.map((p) => [p.id, p]));

      let total = 0;
      const lines: Array<{ p: (typeof prods.rows)[number]; qty: number; amount: number }> = [];
      for (const [pid, qty] of qtyById) {
        const p = byId.get(pid);
        if (!p) throw new HttpError(400, 'Товар не найден');
        if (!p.is_active) throw new HttpError(400, `Товар «${p.name}» недоступен`);
        if (!p.by_weight && qty > 99) throw new HttpError(400, `«${p.name}»: не больше 99 шт за раз`, 'VALIDATION', 'items');
        // Продают только то, что есть на баре: в минус не уходим никогда
        if (p.track_stock && p.stock_qty < qty) {
          const where = settings.separateWarehouse ? 'на баре' : 'в наличии';
          throw new HttpError(
            409,
            p.stock_qty <= 0 ? `«${p.name}»: ${where} нет${settings.separateWarehouse ? ' — выдайте со склада' : ''}` : `«${p.name}»: ${where} только ${qtyText(p.stock_qty, p.by_weight)}`,
            'OUT_OF_STOCK',
          );
        }
        const amount = lineAmount(p.price, qty, p.by_weight);
        total += amount;
        lines.push({ p, qty, amount });
      }

      const sale = await client.query<{ id: number; created_at: Date }>(
        `INSERT INTO sales (created_by, session_id, payment_method, total, note, shift_id, visit_id)
         VALUES ($1, $2, NULL, $3, $4, $5, $6) RETURNING id, created_at`,
        [user.id, b.sessionId ?? null, total, b.note, shift.id, b.visitId ?? null],
      );
      const saleId = sale.rows[0].id;

      for (const l of lines) {
        await client.query(
          `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost, qty_unit)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [saleId, l.p.id, l.p.name, l.p.price, l.qty, l.amount, l.p.cost_price, l.p.by_weight ? 1000 : 1],
        );
        if (l.p.track_stock) {
          await client.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2', [l.qty, l.p.id]);
          await client.query(
            `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by)
             VALUES ($1, $2, 'sale', $3, $4, $5)`,
            [l.p.id, -l.qty, saleId, l.p.cost_price, user.id],
          );
        }
      }

      let paymentMethod: string | null = null;
      let debtAmount = 0;
      if (!b.sessionId && !b.visitId) {
        let settlement = b.settlement ?? { payments: [] };
        if (!b.settlement && b.paymentMethod) {
          settlement = { payments: total > 0 ? [{ method: b.paymentMethod === 'transfer' ? 'card' : b.paymentMethod, amount: total }] : [] };
        }
        const r = await settle(client, {
          due: total,
          settlement,
          source: 'sale',
          saleId,
          user,
          shiftId: shift.id,
          debtReason: 'Бар',
        });
        paymentMethod = r.label;
        debtAmount = r.debtAmount;
        await client.query('UPDATE sales SET payment_method = $1, customer_id = $2 WHERE id = $3', [
          r.label,
          r.customerId,
          saleId,
        ]);
      }
      return { id: saleId, total, createdAt: sale.rows[0].created_at, paymentMethod, debtAmount };
    });

    res.status(201).json({ id: out.id, total: out.total, createdAt: out.createdAt, paymentMethod: out.paymentMethod, debtAmount: out.debtAmount });
  }),
);
