import type { StartPart } from '@hub/kit';

/** С чего начать учебному центру (учебник, глава 64) */
export const schoolStart: StartPart = {
  module: 'school',
  steps: [
    {
      key: 'courses',
      title: 'Добавьте курсы',
      hint: 'Название и цена месяца; группы и расписание — внутри курса.',
      to: '/school',
      action: 'Добавить курсы',
      done: `EXISTS (SELECT 1 FROM school_courses WHERE archived_at IS NULL)`,
    },
  ],
};
