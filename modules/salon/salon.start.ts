import type { StartPart } from '@hub/kit';

/** С чего начать салону (учебник, глава 64) */
export const salonStart: StartPart = {
  module: 'salon',
  steps: [
    {
      key: 'services',
      title: 'Добавьте услуги и цены',
      hint: 'Название, цена и длительность: по длительности программа сама считает, когда мастер освободится.',
      to: '/settings?tab=services',
      action: 'Добавить услуги',
      done: `EXISTS (SELECT 1 FROM services WHERE is_active)`,
    },
    {
      key: 'master',
      title: 'Отметьте мастеров',
      hint: 'Мастер — это сотрудник с ролью «Мастер» или с переключателем «Работает мастером». Стрижёте сами? Включите его у своего второго входа.',
      to: '/staff',
      action: 'Добавить мастера',
      done: `EXISTS (SELECT 1 FROM users WHERE business_id = app_business_id() AND is_active AND is_master)`,
    },
  ],
};
