import type { ScreenModule } from '../../shared/screens';
import { solidPage } from '../../solid/page';

const PERMS = ['shop.manage', 'shop.pay', 'reports.view'] as const;

/** Магазин */
export const shopScreen: ScreenModule = {
  module: 'shop',
  pages: [{ path: '/shop', load: solidPage(() => import('./shop.page.solid')), module: 'shop', perms: [...PERMS], title: 'Магазин' }],
  nav: [{ to: '/shop', label: 'Магазин', icon: 'store', module: 'shop', perms: [...PERMS], group: 'work', order: 60, tab: { order: 60 } }],
  customerPerms: ['shop.manage', 'shop.pay'],
  sellsWith: ['shop'],
  discounts: true,
  audit: {
    actions: {
      'shop.pay': 'Оплата заказа магазина',
      'shop.cancel': 'Заказ магазина отменён',
      'shop.online_settings': 'Заказы из Telegram: настройка изменена',
    },
    kinds: {
      shop_order: { icon: 'store', label: 'Заказ магазина', tone: 'card' },
    },
  },
  staff: {
    perms: [
      { perm: 'shop.manage', label: 'Заказы магазина', desc: 'Собирать заказ из общего каталога: самовывоз или доставка', on: 'Клиент написал список — кассир собирает заказ из тех же товаров, что на кассе.', off: 'Заказы магазина не собирает.', group: 'Магазин и доставка', groupOrder: 60, order: 10 },
      { perm: 'shop.pay', label: 'Оплата заказа магазина', desc: 'Принять деньги в общую кассу и списать товар со склада', on: 'Заказ оплачен наличными — чек и склад те же, что у обычной продажи.', off: 'Оплату заказа принимает кассир.', group: 'Магазин и доставка', groupOrder: 60, order: 20 },
    ],
  },
};
