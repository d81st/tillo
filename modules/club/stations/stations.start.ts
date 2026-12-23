import type { StartPart } from '@hub/kit';

/** С чего начать клубу (учебник, глава 64) */
export const stationsStart: StartPart = {
  module: 'stations',
  steps: [
    {
      key: 'stations',
      title: 'Добавьте столы и приставки',
      hint: 'Название и цена часа. Дешевле днём или дороже ночью — это потом, во вкладке «Тарифы».',
      to: '/settings?tab=stations',
      action: 'Добавить точки',
      done: `EXISTS (SELECT 1 FROM stations WHERE is_active)`,
    },
  ],
};
