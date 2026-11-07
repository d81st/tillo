import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody } from '../../middleware/errors.js';
import { can, requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { getSettings } from '../../lib/settings.js';
import { getOpenShift } from '../../lib/shift.js';
import { findOrCreateSupplier, paySupplier } from '../suppliers/routes.js';
import { lineAmount, ownerHandsOff } from './model.js';

export const supplyRouter = Router();

/* ============================== Приход от поставщика ============================== */

/**
 * Приход товара документом: поставщик и позиции с количеством и закупочной ценой.
 * Остаток растёт (при отдельном складе — на складе), закупочная цена товара обновляется.
 * Оплатили поставщику сразу — это расход «Закупка» (наличные — из кассы открытой смены).
 */
supplyRouter.post(
  '/receipts',
  requirePerm('bar.sell', 'bar.manage'),
  ownerHandsOff,
  asyncHandler(async (req, res) => {
    const d = parseBody(
      z.object({
        supplier: z.string().trim().max(80).optional().default(''),
        // Поставщик из справочника; иначе — по названию (найдём или заведём)
        supplierId: z.number().int().positive().optional(),
        items: z
          .array(
            z.object({
              productId: z.number().int(),
              // Штуки или граммы (товар на вес); цена — за штуку или за кг
              qty: z.number().int().min(1, 'Количество — от 1').max(10_000_000),
              unitCost: z.number().int().min(0).max(1_000_000_000),
            }),
          )
          .min(1, 'Добавьте хотя бы один товар')
          .max(200, 'Не больше 200 позиций'),
        paidMethod: z.enum(['cash', 'card']).nullable().optional().default(null),
        // Оплачено сейчас (частично); без суммы при выбранной оплате — весь приход. Остаток — долг поставщику
        paidAmount: z.number().int().min(0).optional(),
        comment: z.string().trim().max(300).optional().default(''),
      }),
      req.body,
      'Проверьте позиции прихода',
    );
    const user = req.user!;
    if (d.paidMethod && !(can(user, 'expenses.manage') && user.modules.includes('expenses'))) {
      throw new HttpError(403, 'Оплату поставщику проводит сотрудник с правом на расходы. Сохраните приход без оплаты.', 'FORBIDDEN', 'paidMethod');
    }
    if (new Set(d.items.map((i) => i.productId)).size !== d.items.length) {
      throw new HttpError(400, 'Товар указан дважды — сложите количество в одну строку', 'VALIDATION', 'items');
    }
    const result = await withTx(async (client) => {
      const { separateWarehouse } = await getSettings(client);
      const loc = separateWarehouse ? 'warehouse' : 'bar';
      // Товар на вес: количество в граммах, цена за кг
      const weighted = new Set(
        (await client.query<{ id: number }>('SELECT id FROM products WHERE id = ANY($1::int[]) AND by_weight', [d.items.map((i) => i.productId)])).rows.map((r) => r.id),
      );
      const total = d.items.reduce((s, i) => s + lineAmount(i.unitCost, i.qty, weighted.has(i.productId)), 0);
      const shift = await getOpenShift(client);
      // Поставщик: из справочника или по названию
      let supplier: { id: number; name: string } | null = null;
      if (d.supplierId) {
        supplier = (await client.query<{ id: number; name: string }>('SELECT id, name FROM suppliers WHERE id = $1', [d.supplierId])).rows[0] ?? null;
        if (!supplier) throw new HttpError(400, 'Поставщик не найден', 'VALIDATION', 'supplier');
      } else if (d.supplier) {
        supplier = await findOrCreateSupplier(client, d.supplier);
      }
      const paid = d.paidMethod ? Math.min(d.paidAmount ?? total, total) : 0;
      if (d.paidMethod && d.paidAmount !== undefined && d.paidAmount > total) {
        throw new HttpError(400, 'Оплачено больше суммы прихода', 'VALIDATION', 'paidAmount');
      }
      // Долг поставщику ведётся, только если поставщик указан; приход без поставщика и без оплаты — просто товар на склад
      if (d.paidMethod === 'cash' && paid > 0 && !shift) throw new HttpError(400, 'Смена не открыта — оплатить из кассы нельзя', 'NO_SHIFT', 'paidMethod');
      const r = await client.query<{ id: number }>(
        `INSERT INTO stock_receipts (supplier, supplier_id, total, items_count, paid_method, comment, shift_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [supplier?.name ?? d.supplier, supplier?.id ?? null, total, d.items.length, paid > 0 ? d.paidMethod : null, d.comment, shift?.id ?? null, user.id],
      );
      const receiptId = r.rows[0].id;
      let expenseId: number | null = null;
      if (paid > 0 && d.paidMethod) {
        if (supplier) {
          expenseId = (await paySupplier(client, { supplierId: supplier.id, supplierName: supplier.name, amount: paid, method: d.paidMethod, receiptId, note: `приход #${receiptId}`, user })).expenseId;
        } else {
          const e = await client.query<{ id: number }>(
            `INSERT INTO expenses (amount, category, payment_method, comment, shift_id, created_by)
             VALUES ($1, 'purchase', $2, $3, $4, $5) RETURNING id`,
            [paid, d.paidMethod, `Приход: ${d.items.length} поз.`, shift?.id ?? null, user.id],
          );
          expenseId = e.rows[0].id;
        }
        await client.query('UPDATE stock_receipts SET expense_id = $1 WHERE id = $2', [expenseId, receiptId]);
      }
      for (const i of d.items) {
        const upd = await client.query(
          `UPDATE products SET ${loc === 'bar' ? 'stock_qty = stock_qty' : 'warehouse_qty = warehouse_qty'} + $1,
                  track_stock = TRUE, cost_price = $2
           WHERE id = $3 AND is_active`,
          [i.qty, i.unitCost, i.productId],
        );
        if (!upd.rowCount) throw new HttpError(400, 'Товар не найден или скрыт', 'VALIDATION', 'items');
        await client.query(
          `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by, receipt_id, shift_id)
           VALUES ($1, $2, 'in', $3, $4, $5, $6, $7, $8)`,
          [i.productId, i.qty, loc, i.unitCost, supplier ? `Приход от «${supplier.name}»` : 'Приход', user.id, receiptId, shift?.id ?? null],
        );
      }
      await audit(client, user.id, 'stock.receipt', 'receipt', receiptId, null, { supplier: supplier?.name ?? '', total, items: d.items.length, paid, method: d.paidMethod });
      return { id: receiptId, total, itemsCount: d.items.length, expenseId, paid, debt: total - paid, supplierId: supplier?.id ?? null };
    });
    res.status(201).json(result);
  }),
);

// Последние приходы: поставщик, сумма, позиции
supplyRouter.get(
  '/receipts',
  requirePerm('bar.sell', 'bar.manage'),
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT r.id, r.supplier, r.supplier_id, r.total, r.items_count, r.paid_method, r.comment, r.created_at,
              COALESCE((SELECT SUM(sp.amount) FROM supplier_payments sp LEFT JOIN expenses e ON e.id = sp.expense_id
                        WHERE sp.receipt_id = r.id AND (e.id IS NULL OR e.deleted_at IS NULL)), 0) AS paid_now,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by,
              COALESCE((SELECT json_agg(json_build_object('name', p.name, 'qty', m.qty_delta, 'unitCost', m.unit_cost, 'byWeight', p.by_weight) ORDER BY m.id)
                        FROM stock_moves m JOIN products p ON p.id = m.product_id WHERE m.receipt_id = r.id), '[]') AS items
       FROM stock_receipts r LEFT JOIN users u ON u.id = r.created_by
       ORDER BY r.created_at DESC LIMIT 50`,
    );
    res.json(
      rows.map((r) => ({
        id: r.id,
        supplier: r.supplier,
        supplierId: r.supplier_id,
        total: Number(r.total),
        // Оплачено при приходе (без поставщика — по старому признаку)
        paidAtReceipt: r.supplier_id ? Number(r.paid_now) : r.paid_method ? Number(r.total) : 0,
        itemsCount: r.items_count,
        paidMethod: r.paid_method,
        comment: r.comment,
        createdAt: r.created_at,
        createdBy: r.created_by,
        items: r.items,
      })),
    );
  }),
);
