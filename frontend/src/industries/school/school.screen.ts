import type { ScreenModule } from '../../shared/screens';

const PERMS = ['school.manage', 'school.pay', 'school.own', 'reports.view'] as const;

/** Учебный центр; учитель (мастер) без салона сразу попадает сюда */
export const schoolScreen: ScreenModule = {
  module: 'school',
  pages: [{ path: '/school', load: () => import('./school.page'), module: 'school', perms: [...PERMS], title: 'Учебный центр' }],
  nav: [{ to: '/school', label: 'Учебный центр', icon: 'book', module: 'school', perms: [...PERMS], group: 'work', order: 80, tab: { order: 80, label: 'Учёба' } }],
  home: (u) => (u.role === 'master' && u.modules.includes('school') && !u.modules.includes('salon') ? '/school' : null),
  customerPerms: ['school.manage', 'school.pay'],
};
