import type { StartPart } from '@hub/kit';

/** С чего начать гостинице (учебник, глава 64) */
export const hotelStart: StartPart = {
  module: 'hotel',
  steps: [
    {
      key: 'rooms',
      title: 'Добавьте номера',
      hint: 'Название и цена ночи; для пятницы и субботы цена может быть своя.',
      to: '/hotel',
      action: 'Добавить номера',
      done: `EXISTS (SELECT 1 FROM hotel_rooms WHERE is_active)`,
    },
  ],
};
