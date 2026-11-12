import { z } from 'zod';
import { query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { withTx } from '../../core/db.js';
import { audit } from '../../core/audit.js';
import { getSettings } from '../../core/settings.js';
import { consumeBatches, moveBatchQty } from './products.batches.js';
import { moveStockSchema } from './products.stock.schema.js';

export async function moveStock(id: number, d: z.infer<typeof moveStockSchema>, userId: number) {
  const result = await withTx(async (client) => {
    const { separateWarehouse } = await getSettings(client);
    if (!separateWarehouse && (d.kind === 'to_bar' || d.kind === 'to_warehouse')) {
      throw new HttpError(400, 'Отдельный склад выключен в настройках клуба — весь товар на баре', 'VALIDATION', 'kind');
    }
    const cur = await client.query<{ name: string; stock_qty: number; warehouse_qty: number; cost_price: number }>(
      'SELECT name, stock_qty, warehouse_qty, cost_price FROM products WHERE id = $1 FOR UPDATE',
      [id],
    );
    const p = cur.rows[0];
    if (!p) throw new HttpError(404, 'Товар не найден');
    // Где меняется остаток: без отдельного склада — всегда бар; приход по умолчанию — на склад
    const loc: 'bar' | 'warehouse' = !separateWarehouse ? 'bar' : d.location ?? (d.kind === 'in' ? 'warehouse' : 'bar');
    const have = (l: 'bar' | 'warehouse') => (l === 'bar' ? p.stock_qty : p.warehouse_qty);
    const moves: Array<{ loc: 'bar' | 'warehouse'; delta: number }> = [];
    if (d.kind === 'in') moves.push({ loc, delta: d.qty });
    else if (d.kind === 'inventory') moves.push({ loc, delta: d.qty - have(loc) });
    else if (d.kind === 'writeoff') {
      if (d.qty > have(loc)) throw new HttpError(409, `Списать можно не больше ${have(loc)} — столько ${loc === 'bar' ? 'на баре' : 'на складе'}`, 'NOT_ENOUGH', 'qty');
      moves.push({ loc, delta: -d.qty });
    } else {
      const from = d.kind === 'to_bar' ? 'warehouse' : 'bar';
      const to = d.kind === 'to_bar' ? 'bar' : 'warehouse';
      if (d.qty > have(from)) throw new HttpError(409, `${from === 'warehouse' ? 'На складе' : 'На баре'} только ${have(from)} — больше не перенести`, 'NOT_ENOUGH', 'qty');
      moves.push({ loc: from, delta: -d.qty }, { loc: to, delta: d.qty });
    }
    for (const m of moves) {
      if (m.delta === 0) continue;
      await client.query(
        `UPDATE products SET ${m.loc === 'bar' ? 'stock_qty = stock_qty' : 'warehouse_qty = warehouse_qty'} + $1, track_stock = TRUE,
                cost_price = COALESCE($2, cost_price)
         WHERE id = $3`,
        [m.delta, d.kind === 'in' && d.unitCost !== undefined ? d.unitCost : null, id],
      );
      await client.query(
        `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, m.delta, d.kind, m.loc, d.unitCost ?? p.cost_price, d.comment, userId],
      );
    }
    if (d.kind === 'writeoff') await consumeBatches(client, id, d.qty, loc);
    else if (d.kind === 'inventory' && d.qty < have(loc)) await consumeBatches(client, id, have(loc) - d.qty, loc);
    else if (d.kind === 'to_bar') await moveBatchQty(client, id, d.qty, 'warehouse', 'bar');
    else if (d.kind === 'to_warehouse') await moveBatchQty(client, id, d.qty, 'bar', 'warehouse');
    const after = await client.query<{ stock_qty: number; warehouse_qty: number }>('SELECT stock_qty, warehouse_qty FROM products WHERE id = $1', [id]);
    // Всё, что не продажа, видно владельцу в журнале: кто, что, сколько
    await audit(
      client,
      userId,
      `stock.${d.kind}`,
      'product',
      id,
      { bar: p.stock_qty, warehouse: p.warehouse_qty },
      { bar: after.rows[0].stock_qty, warehouse: after.rows[0].warehouse_qty, qty: d.qty, location: loc },
      d.comment,
    );
    return { stockQty: after.rows[0].stock_qty, warehouseQty: after.rows[0].warehouse_qty };
  });
  return (result);
}

export async function productMoves(id: number) {
  const { rows } = await query(
    `SELECT m.id, m.qty_delta, m.kind, m.location, m.unit_cost, m.comment, m.created_at, m.sale_id,
            COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by
     FROM stock_moves m LEFT JOIN users u ON u.id = m.created_by
     WHERE m.product_id = $1 ORDER BY m.created_at DESC LIMIT 100`,
    [id],
  );
  return (
    rows.map((r) => ({
      id: r.id,
      qtyDelta: r.qty_delta,
      kind: r.kind,
      location: r.location,
      unitCost: r.unit_cost,
      comment: r.comment,
      createdAt: r.created_at,
      saleId: r.sale_id,
      createdBy: r.created_by,
    }))
  );
}
