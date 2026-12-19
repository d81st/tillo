import { type Db } from '@hub/kit';
import type { ShopOrder } from './shop.types.js';

/** Заказ магазина вместе с позициями. Общий вид для кассы магазина и для доставки. */
export async function shopOrderViews(db: Db, where: string, params: unknown[] = []): Promise<ShopOrder[]> {
  const { rows } = await db.query(
    `SELECT o.*, COALESCE(NULLIF(o.customer_name, ''), c.name, '') AS display_name,
            COALESCE((SELECT json_agg(json_build_object(
                        'id', i.id, 'productId', i.product_id, 'name', i.name, 'price', i.price, 'qty', i.qty) ORDER BY i.id)
                      FROM shop_order_items i WHERE i.order_id = o.id), '[]') AS items
     FROM shop_orders o
     LEFT JOIN customers c ON c.id = o.customer_id
     WHERE ${where}
     ORDER BY o.created_at DESC, o.id DESC`,
    params,
  );
  return rows.map((r) => {
    const items = r.items as ShopOrder['items'];
    const live = items.reduce((s, i) => s + i.price * i.qty, 0);
    return {
      id: r.id as number,
      status: r.status as ShopOrder['status'],
      fulfillment: r.fulfillment as ShopOrder['fulfillment'],
      deliveryStatus: (r.delivery_status as ShopOrder['deliveryStatus']) ?? null,
      customerId: (r.customer_id as number | null) ?? null,
      customerName: (r.display_name as string) || '',
      phone: r.phone as string,
      address: r.address as string,
      note: r.note as string,
      total: r.status === 'paid' ? Number(r.total ?? live) : live,
      saleId: (r.sale_id as number | null) ?? null,
      createdAt: (r.created_at as Date).toISOString(),
      closedAt: r.closed_at ? (r.closed_at as Date).toISOString() : null,
      cancelReason: r.cancel_reason as string,
      source: (r.source as ShopOrder['source']) ?? 'staff',
      items,
    };
  });
}
