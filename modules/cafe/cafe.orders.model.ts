import { type Db, HttpError } from '@hub/kit';
import type { CafeItem, CafeOrder } from './cafe.types.js';

/** Заказы с позициями; время позиций приходит из json_agg строкой, время заказа — приводится к строке ISO */
export async function orderView(db: Db, ids: number[] | null, where = '', params: unknown[] = []): Promise<CafeOrder[]> {
  const { rows } = await db.query(
    `SELECT o.*, t.name AS table_name, COALESCE(NULLIF(w.full_name, ''), w.username) AS waiter_name,
            COALESCE((SELECT json_agg(json_build_object(
                        'id', i.id, 'productId', i.product_id, 'name', i.name, 'price', i.price, 'qty', i.qty, 'note', i.note,
                        'status', i.status, 'cancelReason', i.cancel_reason, 'createdAt', i.created_at, 'sentAt', i.sent_at, 'options', i.options,
                        'readyAt', i.ready_at, 'servedAt', i.served_at) ORDER BY i.id)
                      FROM cafe_order_items i WHERE i.order_id = o.id), '[]') AS items
     FROM cafe_orders o
     LEFT JOIN cafe_tables t ON t.id = o.table_id
     LEFT JOIN users w ON w.id = o.waiter_id
     WHERE ${ids ? 'o.id = ANY($1::int[])' : where}
     ORDER BY o.opened_at, o.id`,
    ids ? [ids] : params,
  );
  return rows.map((r) => {
    const items = r.items as CafeItem[];
    const live = items.filter((i) => i.status !== 'cancelled');
    return {
      id: r.id as number,
      tableId: r.table_id as number | null,
      tableName: (r.table_name as string | null) ?? null,
      status: r.status as 'open' | 'paid' | 'cancelled',
      guests: r.guests as number,
      label: r.label as string,
      note: r.note as string,
      waiterId: r.waiter_id as number | null,
      waiterName: (r.waiter_name as string | null) ?? null,
      openedAt: (r.opened_at as Date).toISOString(),
      closedAt: r.closed_at ? (r.closed_at as Date).toISOString() : null,
      items,
      // Открытый заказ — живая сумма; оплаченный — зафиксированная
      total: r.status === 'paid' ? Number(r.total) : live.reduce((s, i) => s + i.price * i.qty, 0),
      newCount: items.filter((i) => i.status === 'new').length,
      readyCount: items.filter((i) => i.status === 'ready').length,
      discountAmount: Number(r.discount_amount ?? 0),
      serviceAmount: Number(r.service_amount ?? 0),
      cancelReason: r.cancel_reason as string,
    };
  });
}

export async function one(db: Db, id: number): Promise<CafeOrder> {
  const [o] = await orderView(db, [id]);
  if (!o) throw new HttpError(404, 'Заказ не найден');
  return o;
}

export async function lockOrder(db: Db, id: number) {
  const { rows } = await db.query<{ id: number; status: string; table_id: number | null; waiter_id: number | null }>(
    'SELECT id, status, table_id, waiter_id FROM cafe_orders WHERE id = $1 FOR UPDATE',
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Заказ не найден');
  if (rows[0].status !== 'open') throw new HttpError(409, rows[0].status === 'paid' ? 'Заказ уже оплачен' : 'Заказ отменён', 'NOT_ACTIVE');
  return rows[0];
}

/** Сколько этого товара уже в открытых заказах (ещё не оплачено, но обещано гостям) */
async function reserved(db: Db, productId: number, exceptItemId?: number): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT COALESCE(SUM(i.qty), 0)::int AS n FROM cafe_order_items i JOIN cafe_orders o ON o.id = i.order_id
     WHERE o.status = 'open' AND i.product_id = $1 AND i.status <> 'cancelled' AND ($2::int IS NULL OR i.id <> $2)`,
    [productId, exceptItemId ?? null],
  );
  return rows[0].n;
}

export async function assertStock(db: Db, product: { id: number; name: string; track_stock: boolean; stock_qty: number }, qty: number, exceptItemId?: number) {
  if (!product.track_stock) return;
  const left = product.stock_qty - (await reserved(db, product.id, exceptItemId));
  if (left < qty) throw new HttpError(409, left <= 0 ? `«${product.name}» закончился` : `«${product.name}»: осталось ${left}`, 'OUT_OF_STOCK', 'qty');
}

/**
 * Проверить выбор вариантов блюда: из каждой группы «один из» — ровно один, добавки — по желанию.
 * Возвращает снимок (название, прибавка к цене) — он хранится в позиции заказа.
 */
export async function resolveOptions(db: Db, productId: number, ids: number[]): Promise<Array<{ id: number; group: string; name: string; priceDelta: number }>> {
  const { rows } = await db.query<{ id: number; kind: 'one' | 'add'; group_name: string; name: string; price_delta: number }>(
    'SELECT id, kind, group_name, name, price_delta FROM product_options WHERE product_id = $1 AND is_active ORDER BY sort_order, id',
    [productId],
  );
  const unique = [...new Set(ids)];
  const picked = rows.filter((r) => unique.includes(r.id));
  if (picked.length !== unique.length) throw new HttpError(400, 'Вариант блюда не найден — обновите меню', 'VALIDATION', 'options');
  const groups = [...new Set(rows.filter((r) => r.kind === 'one').map((r) => r.group_name))];
  for (const g of groups) {
    const n = picked.filter((r) => r.kind === 'one' && r.group_name === g).length;
    if (n !== 1) throw new HttpError(400, n === 0 ? `Выберите: ${g}` : `${g}: можно выбрать только один вариант`, 'VALIDATION', 'options');
  }
  return picked.map((r) => ({ id: r.id, group: r.kind === 'one' ? r.group_name : '', name: r.name, priceDelta: r.price_delta }));
}
