import type { z } from 'zod';
import { query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { withTx } from '../../core/db.js';
import type { AuthUser } from '../../middleware/auth.js';
import { createReceipt } from './products.supply.service.js';
import type { receiveOrderSchema, supplierOrderSchema } from './products.orders.schema.js';

function dayOf(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function orderView(r: Record<string, unknown>, lines: Array<Record<string, unknown>>) {
  return {
    id: r.id as number,
    supplierId: r.supplier_id as number,
    supplierName: (r.supplier_name as string) ?? '',
    status: r.status as string,
    note: (r.note as string) ?? '',
    receiptId: (r.receipt_id as number | null) ?? null,
    createdAt: r.created_at as Date,
    items: lines.map((l) => ({
      productId: l.product_id as number,
      name: (l.name as string) ?? '',
      qty: Number(l.qty),
      unitCost: Number(l.unit_cost),
      expiresOn: dayOf(l.expires_on),
      byWeight: !!l.by_weight,
    })),
  };
}

export async function listSupplierOrders() {
  const { rows } = await query(
    `SELECT o.id, o.supplier_id, s.name AS supplier_name, o.status, o.note, o.receipt_id, o.created_at
     FROM supplier_orders o JOIN suppliers s ON s.id = o.supplier_id
     ORDER BY (o.status = 'ordered') DESC, o.created_at DESC LIMIT 50`,
  );
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id as number);
  const lines = await query(
    `SELECT l.order_id, l.product_id, p.name, l.qty, l.unit_cost, l.expires_on, p.by_weight
     FROM supplier_order_lines l JOIN products p ON p.id = l.product_id
     WHERE l.order_id = ANY($1::int[]) ORDER BY l.id`,
    [ids],
  );
  return rows.map((r) => orderView(r, lines.rows.filter((l) => l.order_id === r.id)));
}

export async function createSupplierOrder(d: z.infer<typeof supplierOrderSchema>, user: AuthUser) {
  return withTx(async (client) => {
    const supplier = await client.query('SELECT id FROM suppliers WHERE id = $1 AND is_active', [d.supplierId]);
    if (!supplier.rows[0]) throw new HttpError(400, 'Поставщик не найден', 'VALIDATION', 'supplierId');
    const ids = [...new Set(d.items.map((i) => i.productId))];
    const products = await client.query<{ id: number }>('SELECT id FROM products WHERE id = ANY($1::int[]) AND is_active', [ids]);
    if (products.rows.length !== ids.length) throw new HttpError(400, 'Товар не найден или скрыт', 'VALIDATION', 'items');
    const order = await client.query<{ id: number }>(
      `INSERT INTO supplier_orders (supplier_id, note, created_by) VALUES ($1, $2, $3) RETURNING id`,
      [d.supplierId, d.note, user.id],
    );
    const id = order.rows[0].id;
    for (const i of d.items) {
      await client.query(
        `INSERT INTO supplier_order_lines (order_id, product_id, qty, unit_cost, expires_on)
         VALUES ($1, $2, $3, $4, $5::date)`,
        [id, i.productId, i.qty, i.unitCost, i.expiresOn ?? null],
      );
    }
    return { id };
  });
}

export async function cancelSupplierOrder(id: number) {
  const { rowCount } = await query(`UPDATE supplier_orders SET status = 'cancelled' WHERE id = $1 AND status = 'ordered'`, [id]);
  if (!rowCount) throw new HttpError(409, 'Заказ уже принят или отменён', 'NOT_ACTIVE');
  return { ok: true };
}

/** Приехал товар по заказу: обычный приход, остаток и срок годности, заказ закрыт. */
export async function receiveSupplierOrder(id: number, d: z.infer<typeof receiveOrderSchema>, user: AuthUser) {
  const head = await query<{ supplier_id: number; note: string }>(
    `UPDATE supplier_orders SET status = 'received' WHERE id = $1 AND status = 'ordered' RETURNING supplier_id, note`,
    [id],
  );
  const o = head.rows[0];
  if (!o) throw new HttpError(409, 'Заказ уже принят или отменён', 'NOT_ACTIVE');
  const lines = await query<{ product_id: number; qty: number; unit_cost: string; expires_on: Date | null }>(
    'SELECT product_id, qty, unit_cost, expires_on FROM supplier_order_lines WHERE order_id = $1 ORDER BY id',
    [id],
  );
  try {
    const receipt = await createReceipt(
      {
        supplier: '',
        supplierId: o.supplier_id,
        items: lines.rows.map((l) => ({
          productId: l.product_id,
          qty: Number(l.qty),
          unitCost: Number(l.unit_cost),
          expiresOn: dayOf(l.expires_on),
        })),
        paidMethod: d.paidMethod ?? null,
        paidAmount: d.paidAmount,
        comment: `По заказу #${id}${o.note ? `. ${o.note}` : ''}`.slice(0, 300),
      },
      user,
    );
    await query('UPDATE supplier_orders SET receipt_id = $2 WHERE id = $1', [id, receipt.id]);
    return { ...receipt, orderId: id };
  } catch (err) {
    await query(`UPDATE supplier_orders SET status = 'ordered' WHERE id = $1 AND receipt_id IS NULL`, [id]);
    throw err;
  }
}
