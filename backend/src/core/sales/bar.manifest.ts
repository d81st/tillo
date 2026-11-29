import { defineModule } from '../../catalog/manifest.js';

/** Каталог и склад: общие товары — касса, кафе и интернет-магазин продают отсюда */
export const BAR_MODULE = defineModule({
  key: 'bar',
  kind: 'tool',
  label: 'Каталог и склад',
  description: 'Общие товары: касса, кафе и интернет-магазин продают отсюда',
  icon: 'cup',
  requires: [],
  permissions: [
    { key: 'bar.sell', roles: ['admin', 'operator'] },
    // Товары и цены работали и до модулей без привязки к включённости
    { key: 'bar.manage', roles: ['owner', 'admin'], gated: false },
    // Возврат товара покупателем: деньги из кассы — у кассира по умолчанию нет
    { key: 'sales.refund', roles: ['admin'] },
  ],
});
