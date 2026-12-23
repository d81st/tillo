import type { StartPart } from '@hub/kit';

/** С чего начать кафе (учебник, глава 64) */
export const cafeStart: StartPart = {
  module: 'cafe',
  steps: [
    {
      key: 'menu',
      title: 'Заполните меню',
      hint: 'Блюда и напитки с ценой. Категории — это группы на экране официанта и кассы.',
      to: '/bar',
      action: 'Добавить блюда',
      done: `EXISTS (SELECT 1 FROM products WHERE is_active)`,
    },
    {
      key: 'tables',
      title: 'Добавьте столы',
      hint: 'Официант открывает заказ на столе. Продаёте только с собой — этот шаг можно пропустить.',
      to: '/settings?tab=tables',
      action: 'Добавить столы',
      done: `EXISTS (SELECT 1 FROM cafe_tables WHERE is_active)`,
    },
  ],
};
