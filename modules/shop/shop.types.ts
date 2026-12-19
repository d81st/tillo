/**
 * Магазин — один файл типов на сервер и экран (учебник, глава 16): заказ с позициями (его ведёт и доставка)
 * и настройки заказов из Telegram-бота. Время — строкой ISO.
 */

/** Заказ магазина с позициями: общий вид для кассы магазина, доставки и бота */
export interface ShopOrder {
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
  createdAt: string;
  closedAt: string | null;
  cancelReason: string;
  /** Кто собрал заказ: кассир или клиент в Telegram-боте */
  source: 'staff' | 'telegram';
  items: Array<{ id: number; productId: number; name: string; price: number; qty: number }>;
}

export interface ShopOnlineSettings {
  onlineOrders: boolean;
  telegramModule: boolean;
  deliveryModule: boolean;
  botConfigured: boolean;
  /** Ссылка для клиентов: открывает бота сразу на каталоге этого бизнеса */
  orderLink: string | null;
}
