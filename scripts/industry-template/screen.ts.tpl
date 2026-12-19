import type { ScreenModule } from '@/shared/screens';
import { solidPage } from '@/solid/page';

const PERMS = ['__KEY__.manage', '__KEY__.pay', 'reports.view'] as const;

/** __LABEL__: страница в меню «Работа», строка кассы «Оплата» и подписи аудита */
export const __KEY__Screen: ScreenModule = {
  module: '__KEY__',
  pages: [{ path: '/__KEY__', load: solidPage(() => import('./__KEY__.page.solid')), module: '__KEY__', perms: [...PERMS], title: '__LABEL__' }],
  nav: [{ to: '/__KEY__', label: '__LABEL__', icon: '__ICON__', module: '__KEY__', perms: [...PERMS], group: 'work', order: 90, tab: { order: 90, label: '__LABEL__' } }],
  customerPerms: ['__KEY__.manage', '__KEY__.pay'],
  staff: {
    perms: [
      { perm: '__KEY__.manage', label: '__LABEL__: записи', desc: 'Создавать записи, менять статус и сумму', on: 'Администратор добавляет запись, ставит «в работе», потом «готово».', off: 'Записи не ведёт.', group: '__LABEL__', groupOrder: 90, order: 10 },
      { perm: '__KEY__.pay', label: '__LABEL__: оплата', desc: 'Принять оплату по записи в общую кассу смены', on: 'Клиент платит за запись — деньги в кассе смены, остаток уменьшился.', off: 'Оплату принимает администратор.', group: '__LABEL__', groupOrder: 90, order: 20 },
    ],
  },
  cashLines: [{ channel: '__KEY__', order: 90, source: '__KEY__', label: '__LABEL__ — оплаты' }],
  report: {
    directions: {
      order: 90,
      lines: (r) =>
        (r.directions.__KEY__Revenue ?? 0) !== 0
          ? [{ key: '__KEY__', icon: '__ICON__', label: '__LABEL__ — оплаты', value: r.directions.__KEY__Revenue, details: 'kind=payments&source=__KEY__' }]
          : [],
    },
  },
  audit: {
    actions: {
      '__KEY__.create': '__LABEL__: новая запись',
      '__KEY__.update': '__LABEL__: запись изменена',
      '__KEY__.status': '__LABEL__: статус записи',
      '__KEY__.pay': '__LABEL__: оплата',
    },
    kinds: {
      __KEY___item: { icon: '__ICON__', label: 'Запись «__LABEL__»', tone: 'card' },
    },
  },
};
