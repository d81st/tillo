import type { Db } from '../../core/lib/db.js';

export interface ShopOrderView {
  id: number;
  status: 'open' | 'paid' | 'cancelled';
  fulfillment: 'pickup' | 'delivery';
  deliveryStatus: 'ready' | 'out' | 'done' | null;
  customerId: number | null;
  customerName: string;
  phone: string;
  address: string;
  note: string;
  total: number;
  saleId: number | null;
  createdAt: Date;
  closedAt: Date | null;
  cancelReason: string;
  /** Кто собрал заказ: кассир или клиент в Telegram-боте */
  source: 'staff' | 'telegram';
  items: Array<{ id: number; productId: number; name: string; price: number; qty: number }>;
}

/** Заказ магазина вместе с позициями. Общий вид для кассы магазина и для доставки. */
export async function shopOrderViews(db: Db, where: string, params: unknown[] = []): Promise<ShopOrderView[]> {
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
    const items = r.items as ShopOrderView['items'];
    const live = items.reduce((s, i) => s + i.price * i.qty, 0);
    return {
      id: r.id as number,
      status: r.status as ShopOrderView['status'],
      fulfillment: r.fulfillment as ShopOrderView['fulfillment'],
      deliveryStatus: (r.delivery_status as ShopOrderView['deliveryStatus']) ?? null,
      customerId: (r.customer_id as number | null) ?? null,
      customerName: (r.display_name as string) || '',
      phone: r.phone as string,
      address: r.address as string,
      note: r.note as string,
      total: r.status === 'paid' ? Number(r.total ?? live) : live,
      saleId: (r.sale_id as number | null) ?? null,
      createdAt: r.created_at as Date,
      closedAt: (r.closed_at as Date | null) ?? null,
      cancelReason: r.cancel_reason as string,
      source: (r.source as ShopOrderView['source']) ?? 'staff',
      items,
    };
  });
}
