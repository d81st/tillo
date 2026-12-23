import type { StartPart } from '@hub/kit';

/** С чего начать ПК-клубу (учебник, глава 64) */
export const pchallStart: StartPart = {
  module: 'pchall',
  steps: [
    {
      key: 'app',
      title: 'Подключите кассу зала',
      hint: 'Касса ПК-клуба — отдельная программа на компьютере администратора. Создайте её здесь и введите в ней код.',
      to: '/settings?tab=pchall',
      action: 'Подключить кассу',
      done: `EXISTS (SELECT 1 FROM club_apps WHERE paired_at IS NOT NULL AND revoked_at IS NULL)`,
    },
  ],
  first: {
    key: 'first',
    title: 'Посадите первого гостя',
    hint: 'В кассе зала откройте смену и начните сессию — деньги появятся здесь через несколько секунд.',
    done: 'EXISTS (SELECT 1 FROM pc_sessions)',
  },
};
