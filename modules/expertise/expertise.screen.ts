import type { ScreenModule } from '@/shared/screens';
import { solidPage } from '@/solid/page';

const PERMS = ['expertise.manage', 'expertise.pay', 'expertise.own', 'reports.view'] as const;

/** Автоэкспертиза: страница в меню «Работа»; эксперт (роль «мастер») без салона и учёбы сразу попадает сюда */
export const expertiseScreen: ScreenModule = {
  module: 'expertise',
  pages: [
    { path: '/expertise', load: solidPage(() => import('./expertise.page.solid')), module: 'expertise', perms: [...PERMS], title: 'Автоэкспертиза' },
    { path: '/expertise/:id', load: solidPage(() => import('./case.page.solid')), module: 'expertise', perms: [...PERMS], title: 'Автоэкспертиза' },
  ],
  nav: [{ to: '/expertise', label: 'Автоэкспертиза', icon: 'scan', module: 'expertise', perms: [...PERMS], group: 'work', order: 90, tab: { order: 90, label: 'Дела' } }],
  home: (u) => (u.role === 'master' && u.modules.includes('expertise') && !u.modules.includes('salon') && !u.modules.includes('school') ? '/expertise' : null),
  customerPerms: ['expertise.manage', 'expertise.pay'],
  staff: {
    perms: [
      { perm: 'expertise.manage', label: 'Дела автоэкспертизы', desc: 'Принимать дела, назначать эксперта, менять данные и статус, выдавать заключения', on: 'Администратор принимает Malibu 2019, назначает эксперта, потом отмечает «выдано».', off: 'Дела не ведёт.', group: 'Автоэкспертиза', groupOrder: 90, order: 10 },
      { perm: 'expertise.pay', label: 'Оплата заключений', desc: 'Принять оплату за заключение в общую кассу смены', on: 'Клиент платит за заключение — деньги в кассе смены, дело считается оплаченным.', off: 'Оплату принимает администратор.', group: 'Автоэкспертиза', groupOrder: 90, order: 20 },
      { perm: 'expertise.own', label: 'Свои дела (эксперт)', desc: 'Видеть назначенные дела и отмечать осмотр, подготовку заключения и «готово к выдаче»', on: 'Эксперт с телефона отмечает «осмотр проведён», потом «готово к выдаче». Денег и чужих дел не видит.', off: 'Своих дел не видит.', group: 'Автоэкспертиза', groupOrder: 90, order: 30 },
    ],
    roles: [{ role: 'master', label: 'Эксперт', when: (c) => !c.hasModule('salon') && !c.hasModule('school') }],
  },
  cashLines: [{ channel: 'expertise', order: 90, source: 'expertise', label: 'Автоэкспертиза — оплаты' }],
  pult: { sells: true, money: (r) => ({ label: 'Экспертиза', value: r.directions.expertiseRevenue ?? 0, color: 'bg-pause', show: (r.directions.expertiseRevenue ?? 0) > 0 }) },
  report: {
    csv: { days: [['Экспертиза', (d) => d.revenue]] },
    directions: {
      order: 90,
      lines: (r) =>
        (r.directions.expertiseRevenue ?? 0) !== 0
          ? [{ key: 'expertise', icon: 'scan', label: 'Автоэкспертиза — оплаты заключений', value: r.directions.expertiseRevenue, details: 'kind=payments&source=expertise' }]
          : [],
    },
  },
  audit: {
    actions: {
      'expertise.create': 'Автоэкспертиза: новое дело',
      'expertise.update': 'Автоэкспертиза: дело изменено',
      'expertise.status': 'Автоэкспертиза: статус дела',
      'expertise.details': 'Автоэкспертиза: данные заключения',
      'expertise.expert_add': 'Автоэкспертиза: эксперт добавлен',
      'expertise.expert_edit': 'Автоэкспертиза: эксперт изменён',
      'expertise.expert_delete': 'Автоэкспертиза: эксперт удалён',
      'expertise.pay': 'Автоэкспертиза: оплата заключения',
    },
    kinds: {
      expertise_case: { icon: 'scan', label: 'Дело автоэкспертизы', tone: 'card' },
      expertise_expert: { icon: 'user', label: 'Эксперт автоэкспертизы', tone: 'card' },
    },
  },
};
