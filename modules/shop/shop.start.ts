import type { StartPart } from '@hub/kit';

/** С чего начать магазину (учебник, глава 64) */
export const shopStart: StartPart = {
  module: 'shop',
  steps: [
    {
      key: 'goods',
      title: 'Добавьте товары',
      hint: 'Название, цена и остаток; штрихкод — если продаёте сканером.',
      to: '/bar',
      action: 'Добавить товары',
      done: `EXISTS (SELECT 1 FROM products WHERE is_active)`,
    },
  ],
};
