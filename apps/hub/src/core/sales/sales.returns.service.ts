import type { MethodLabel } from '../lib/settlement.js';
import { z } from 'zod';
import { reverseSaleLoyalty } from '../lib/loyalty.js';
import { queueSaleRefund } from '../lib/fiscal.js';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { withTx, num } from '../lib/db.js';
import { requireOpenShift } from '../lib/shift.js';
import { audit } from '../lib/audit.js';
import { qtyText } from '../products/index.js';
import { createReturnSchema } from './sales.returns.schema.js';
import { saleCooked, saleExtra, saleHolder, saleHolders } from './sales.holders.js';
import type { AuthUser } from '../../middleware/auth.js';
import { saleKeeper } from './sales.holders.js';
import { changed } from '../live/index.js';

/* ============================== Возврат товара покупателем ============================== */

/** Почему по чеку нельзя оформить возврат (null — можно) */
async function returnBlocker(db: { query: typeof query }, s: { deleted_at: Date | null; payment_method: string | null; ref_type: string | null; id: number }): Promise<string | null> {
  if (s.deleted_at) return 'Чек удалён';
  if (s.payment_method === null) return 'Чек ещё не оплачен';
  // Товар в чеке отрасли (стол клуба, визит салона) оплачен вместе с ним
  const holder = saleHolder(s.ref_type);
  if (holder) return `Товар оплачен вместе ${holder.together} — возврат через администратора`;
  // Чек в долг: пока долг не закрыт, деньги из кассы не отдаём — сначала примите оплату долга или спишите его
  const debt = await db.query<{ rem: string }>(
    `SELECT COALESCE(SUM(d.amount - d.written_off - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.debt_id = d.id AND p.voided_at IS NULL), 0)), 0) AS rem
     FROM debts d WHERE d.sale_id = $1 AND d.voided_at IS NULL`,
    [s.id],
  );
  if (num(debt.rows[0].rem) > 0) return 'Чек частично в долг — сначала примите оплату долга или спишите его';
  return null;
}

const RETURN_DAYS = 30;

/** Сколько по чеку списано долга: этих денег клиент не платил, и отдавать их нечем */
async function writtenOff(db: { query: typeof query }, saleId: number): Promise<number> {
  const { rows } = await db.query<{ n: string }>('SELECT COALESCE(SUM(written_off), 0) AS n FROM debts WHERE sale_id = $1 AND voided_at IS NULL', [saleId]);
  return num(rows[0].n);
}

/** Уже возвращено сверх товаров: итог возвратов минус их позиции */
const EXTRA_BACK = `(SELECT COALESCE(SUM(r.total), 0) FROM sale_returns r WHERE r.sale_id = $1)
  - (SELECT COALESCE(SUM(ri.amount), 0) FROM sale_return_items ri JOIN sale_returns r ON r.id = ri.return_id WHERE r.sale_id = $1)`;

/** Надбавка чека (обслуживание) и сколько её уже вернули */
async function extraOf(db: { query: typeof query }, saleId: number): Promise<{ title: string; amount: number; refunded: number } | null> {
  const e = await saleExtra(db as Parameters<typeof saleExtra>[0], saleId);
  if (!e) return null;
  const { rows } = await db.query<{ n: string }>(`SELECT ${EXTRA_BACK} AS n`, [saleId]);
  return { ...e, refunded: num(rows[0].n) };
}

/**
 * Можно ли вернуть позицию на полку. Блюдо по техкарте или приготовленное на заказ — нет: продукты уже потрачены, и их себестоимость
 * из отчёта не уходит. Кола из того же заказа (её остаток ведут) — можно.
 */
const SHELF = `(NOT EXISTS (SELECT 1 FROM product_recipe_items x WHERE x.product_id = si.product_id)
  AND (NOT $2::boolean OR COALESCE((SELECT p.track_stock FROM products p WHERE p.id = si.product_id), FALSE)))`;

export async function returnableSales(q: string) {
  const params: unknown[] = [RETURN_DAYS, saleHolders().map((h) => h.type)];
  let cond = '';
  if (/^\d{1,9}$/.test(q)) {
    params.push(Number(q));
    cond = `AND s.id = $${params.length}`;
  } else if (q) {
    params.push(`%${q.toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    cond = `AND EXISTS (SELECT 1 FROM sale_items x WHERE x.sale_id = s.id AND LOWER(x.product_name) LIKE $${params.length})`;
  }
  const { rows } = await query(
    `SELECT s.id, s.created_at, s.total, s.payment_method,
            COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by,
            (SELECT COALESCE(SUM(r.total), 0) FROM sale_returns r WHERE r.sale_id = s.id) AS returned,
            (SELECT json_agg(json_build_object('name', si.product_name, 'qty', si.qty, 'qtyUnit', si.qty_unit) ORDER BY si.id)
               FROM sale_items si WHERE si.sale_id = s.id) AS items
     FROM sales s JOIN users u ON u.id = s.created_by
     WHERE s.kept_by IS NULL AND s.deleted_at IS NULL AND s.payment_method IS NOT NULL AND (s.ref_type IS NULL OR s.ref_type <> ALL($2::text[]))
       AND s.created_at > now() - make_interval(days => $1) ${cond}
     ORDER BY s.created_at DESC LIMIT 30`,
    params,
  );
  return (
    rows.map((r) => ({
      id: r.id as number,
      createdAt: r.created_at as Date,
      total: num(r.total),
      paymentMethod: r.payment_method as MethodLabel,
      createdBy: r.created_by as string,
      returned: num(r.returned),
      items: (r.items ?? []) as Array<{ name: string; qty: number; qtyUnit: number }>,
    }))
  );
}

export async function returnInfo(id: number) {
  const s = (
    await query<{ id: number; created_at: Date; total: string; payment_method: string | null; ref_type: string | null; deleted_at: Date | null }>(
      'SELECT id, created_at, total, payment_method, ref_type, deleted_at FROM sales WHERE id = $1',
      [id],
    )
  ).rows[0];
  if (!s) throw new HttpError(404, 'Чек не найден');
  const items = await query(
    `SELECT si.id, si.product_id, si.product_name, si.qty, si.qty_unit, si.amount, si.returned_qty, ${SHELF} AS shelf,
            COALESCE((SELECT SUM(ri.amount) FROM sale_return_items ri WHERE ri.sale_item_id = si.id), 0) AS refunded
     FROM sale_items si WHERE si.sale_id = $1 ORDER BY si.id`,
    [id, await saleCooked(pool, id)],
  );
  const returns = await query(
    `SELECT r.id, r.created_at, r.total, r.method, r.reason, COALESCE(NULLIF(u.full_name, ''), u.username) AS by
     FROM sale_returns r LEFT JOIN users u ON u.id = r.created_by WHERE r.sale_id = $1 ORDER BY r.id`,
    [id],
  );
  const extra = await extraOf(pool, id);
  const back = items.rows.reduce((sum, r) => sum + num(r.amount) - num(r.refunded), 0) + (extra ? extra.amount - extra.refunded : 0);
  const old = Date.now() - new Date(s.created_at).getTime() > RETURN_DAYS * 86400_000;
  return ({
    id: s.id,
    createdAt: s.created_at,
    total: num(s.total),
    paymentMethod: s.payment_method,
    /** Больше этого деньгами не вернуть: по чеку в долг, который списали, клиент заплатил не всё */
    refundable: Math.max(0, back - (await writtenOff(pool, id))),
    /** Обслуживание: возвращается вместе с блюдами, в той же доле */
    extra,
    blocker: old ? `Чеку больше ${RETURN_DAYS} дней` : await returnBlocker(pool, s),
    items: items.rows.map((r) => ({
      id: r.id,
      productId: r.product_id,
      name: r.product_name,
      qty: r.qty,
      qtyUnit: r.qty_unit,
      amount: num(r.amount),
      returnedQty: r.returned_qty,
      refunded: num(r.refunded),
      /** Товар можно вернуть на полку; блюдо — нет */
      shelf: r.shelf as boolean,
    })),
    returns: returns.rows.map((r) => ({ id: r.id, createdAt: r.created_at, total: num(r.total), method: r.method, reason: r.reason, by: r.by })),
  });
}

export async function createReturn(id: number, b: z.infer<typeof createReturnSchema>, user: AuthUser) {
  const out = await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const s = (
      await client.query<{ id: number; created_at: Date; deleted_at: Date | null; payment_method: string | null; ref_type: string | null; kept_by: string | null; total: string }>(
        'SELECT id, created_at, deleted_at, payment_method, ref_type, kept_by, total FROM sales WHERE id = $1 FOR UPDATE',
        [id],
      )
    ).rows[0];
    if (!s) throw new HttpError(404, 'Чек не найден');
    const keeper = saleKeeper(s.kept_by);
    if (keeper) throw new HttpError(400, keeper.returnError, 'NOT_RETURNABLE');
    if (Date.now() - new Date(s.created_at).getTime() > RETURN_DAYS * 86400_000) throw new HttpError(400, `Чеку больше ${RETURN_DAYS} дней — возврат не оформить`, 'TOO_OLD');
    const blocker = await returnBlocker(client, s);
    if (blocker) throw new HttpError(400, blocker, 'NOT_RETURNABLE');

    const rows = await client.query<{ id: number; product_id: number; product_name: string; qty: number; qty_unit: number; amount: string; unit_cost: number; returned_qty: number; refunded: string; shelf: boolean }>(
      `SELECT si.id, si.product_id, si.product_name, si.qty, si.qty_unit, si.amount, si.unit_cost, si.returned_qty, ${SHELF} AS shelf,
              COALESCE((SELECT SUM(ri.amount) FROM sale_return_items ri WHERE ri.sale_item_id = si.id), 0) AS refunded
       FROM sale_items si WHERE si.sale_id = $1 FOR UPDATE OF si`,
      [id, await saleCooked(client, id)],
    );
    const byId = new Map(rows.rows.map((r) => [r.id, r]));
    let goods = 0;
    let cost = 0;
    const lines: Array<{ it: (typeof rows.rows)[number]; qty: number; amount: number; restock: boolean }> = [];
    for (const i of b.items) {
      const it = byId.get(i.saleItemId);
      if (!it) throw new HttpError(400, 'Позиции нет в этом чеке', 'VALIDATION', 'items');
      const left = it.qty - it.returned_qty;
      if (i.qty > left) {
        const w = it.qty_unit === 1000;
        throw new HttpError(400, `«${it.product_name}»: вернуть можно не больше ${qtyText(left, w)}${w ? '' : ' шт'}`, 'VALIDATION', 'items');
      }
      // Считаем нарастающим итогом: частичные возвраты в сумме дают ровно цену позиции, как бы её ни делили
      const amount = Math.round((num(it.amount) * (it.returned_qty + i.qty)) / it.qty) - num(it.refunded);
      goods += amount;
      const restock = i.restock && it.shelf;
      if (restock) cost += Math.round((it.unit_cost * i.qty) / it.qty_unit);
      lines.push({ it, qty: i.qty, amount, restock });
    }

    // Обслуживание — в той же доле, что и блюда, и тоже нарастающим итогом: вернули всё — вернётся весь чек
    const extra = await extraOf(client, id);
    const saleGoods = rows.rows.reduce((sum, r) => sum + num(r.amount), 0);
    const refunded = rows.rows.reduce((sum, r) => sum + num(r.refunded), 0);
    const service = extra && saleGoods > 0 ? Math.max(0, Math.round((extra.amount * (refunded + goods)) / saleGoods) - extra.refunded) : 0;
    const total = goods + service;
    // Товар возвращают на полную стоимость, а деньгами — только то, что клиент за чек отдал
    const kept = saleGoods - refunded + (extra ? extra.amount - extra.refunded : 0) - (await writtenOff(client, id));
    const money = Math.max(0, Math.min(total, kept));
    const pay = money > 0
      ? (
          await client.query<{ id: number }>(
            `INSERT INTO payments (created_by, shift_id, method, amount, source, kind, sale_id, note)
             VALUES ($1, $2, $3, $4, 'sale', 'refund', $5, $6) RETURNING id`,
            [user.id, shift.id, b.method, -money, id, `Возврат по чеку #${id}: ${b.reason}`],
          )
        ).rows[0].id
      : null;
    const r = await client.query<{ id: number }>(
      `INSERT INTO sale_returns (sale_id, shift_id, total, cost, method, reason, payment_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [id, shift.id, total, cost, b.method, b.reason, pay, user.id],
    );
    const returnId = r.rows[0].id;
    // Баллы — в доле от всего чека: часть списанных — обратно клиенту, часть начисленных — снимаем. Именно всего: в счёте гостиницы
    // товары — малая часть, и возврат одной колы не должен отнять баллы за всё проживание
    const check = num(s.total);
    if (check > 0 && total > 0) await reverseSaleLoyalty(client, id, user.id, Math.min(1, total / check));
    // Чек возврата в налоговую — по возвращённым позициям (если продажа уже пробита)
    if (money > 0) {
      await queueSaleRefund(client, {
        saleId: id,
        returnId,
        method: b.method,
        userId: user.id,
        lines: money < total ? [{ name: `Возврат по чеку #${id}`, ikpu: '', qty: 1, price: money, amount: money }] : [
          ...lines.map((l) => {
            const qty = l.qty / (l.it.qty_unit || 1);
            return { name: l.it.product_name, ikpu: '', qty, price: qty > 0 ? Math.round(l.amount / qty) : l.amount, amount: l.amount };
          }),
          ...(service > 0 ? [{ name: extra!.title, ikpu: '', qty: 1, price: service, amount: service }] : []),
        ],
      });
    }
    for (const l of lines) {
      await client.query('INSERT INTO sale_return_items (return_id, sale_item_id, qty, amount, restocked) VALUES ($1, $2, $3, $4, $5)', [
        returnId, l.it.id, l.qty, l.amount, l.restock,
      ]);
      await client.query('UPDATE sale_items SET returned_qty = returned_qty + $1 WHERE id = $2', [l.qty, l.it.id]);
      if (l.restock) {
        changed('products');
        // На полку: товар снова в продаже (с учётом остатка — даже если склад по нему раньше не вели)
        const p = await client.query<{ track_stock: boolean }>('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 RETURNING track_stock', [l.qty, l.it.product_id]);
        if (p.rows[0]?.track_stock) {
          await client.query(
            `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by, sale_id, shift_id)
             VALUES ($1, $2, 'return', 'bar', $3, $4, $5, $6, $7)`,
            [l.it.product_id, l.qty, l.it.unit_cost, `Возврат по чеку #${id}`, user.id, id, shift.id],
          );
        }
      }
    }
    await audit(client, user.id, 'sale.return', 'sale', id, null, {
      returnId,
      total,
      money,
      ...(service > 0 ? { service } : {}),
      method: b.method,
      items: lines.map((l) => ({ name: l.it.product_name, qty: l.qty, qtyUnit: l.it.qty_unit, amount: l.amount, restock: l.restock })),
    }, b.reason);
    return { id: returnId, total, money, service, method: b.method };
  });
  return (out);
}
