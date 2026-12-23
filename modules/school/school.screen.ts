import type { ScreenModule } from '@/shared/screens';
import { solidPage } from '@/solid/page';

const PERMS = ['school.manage', 'school.pay', 'school.own', 'reports.view'] as const;

/** Учебный центр; учитель (мастер) без салона сразу попадает сюда */
export const schoolScreen: ScreenModule = {
  module: 'school',
  pages: [{ path: '/school', load: solidPage(() => import('./school.page.solid')), module: 'school', perms: [...PERMS], title: 'Учебный центр' }],
  nav: [{ to: '/school', label: 'Учебный центр', icon: 'book', module: 'school', perms: [...PERMS], group: 'work', order: 80, tab: { order: 80, label: 'Учёба' } }],
  home: (u) => (u.role === 'master' && u.modules.includes('school') && !u.modules.includes('salon') ? '/school' : null),
  customerPerms: ['school.manage', 'school.pay'],
  sellsWith: ['school'],
  // Учитель — та же роль «мастер»; если салон тоже включён, роль называется «Мастер»
  staff: {
    perms: [
      { perm: 'school.manage', label: 'Ученики и группы', desc: 'Записывать учеников, вести группы и курсы, отмечать посещаемость любой группы', on: 'Администратор записывает Азиза в группу «IELTS вечер» с 15-го — начисление считается само.', off: 'Учеников и группы не ведёт.', group: 'Учебный центр', groupOrder: 70, order: 10 },
      { perm: 'school.pay', label: 'Оплата обучения', desc: 'Принять оплату за месяц в общую кассу', on: 'Мама Азиза платит за ноябрь — деньги в кассе смены, долг ученика уменьшился.', off: 'Оплату за обучение принимает администратор.', group: 'Учебный центр', groupOrder: 70, order: 20 },
      { perm: 'school.own', label: 'Свои группы (учитель)', desc: 'Видеть свои группы и расписание, отмечать посещаемость своих занятий', on: 'Учитель с телефона отмечает, кто пришёл на урок; родителю пропустившего приходит сообщение.', off: 'Своих групп не видит.', group: 'Учебный центр', groupOrder: 70, order: 30 },
      { perm: 'school.refund', label: 'Возврат за обучение', desc: 'Вернуть переплату из кассы, когда ученик ушёл', on: 'Ученик ушёл посреди месяца — администратор возвращает переплату наличными.', off: 'Возврат переплаты делает администратор.', group: 'Учебный центр', groupOrder: 70, order: 40 },
    ], roles: [{ role: 'master', label: 'Учитель', when: (c) => !c.hasModule('salon') }] },
  cashLines: [{ channel: 'tuition', order: 70, source: 'tuition', label: 'Оплата обучения' }],
  pult: { sells: true, money: (r) => ({ label: 'Обучение', value: r.directions.tuitionRevenue ?? 0, color: 'bg-pause', show: (r.directions.tuitionRevenue ?? 0) > 0 }) },
  report: {
    csv: { days: [['Обучение', (d) => d.revenue]] },
    directions: {
      order: 40,
      lines: (r) =>
        (r.directions.tuitionRevenue ?? 0) !== 0
          ? [{ key: 'tuition', icon: 'book', label: 'Обучение — оплаты за месяц', value: r.directions.tuitionRevenue, details: 'kind=payments&source=tuition' }]
          : [],
    },
  },
  audit: {
    actions: {
      'school.settings': 'Настройки учебного центра',
      'school.course.create': 'Новый курс',
      'school.course.update': 'Курс изменён',
      'school.group.create': 'Новая группа',
      'school.group.update': 'Группа изменена',
      'school.enroll': 'Ученик записан в группу',
      'school.leave': 'Ученик ушёл из группы',
      'school.price': 'Цена для ученика',
      'school.charge': 'Начисление за обучение',
      'school.pay': 'Оплата обучения',
      'school.refund': 'Возврат за обучение',
      'school.attendance': 'Посещаемость отмечена',
      'school.attendance.remove': 'Отметка посещаемости снята',
      'school.student.update': 'Данные ученика',
    },
    kinds: {
      school_course: { icon: 'book', label: 'Курс', tone: 'accent' },
      school_group: { icon: 'users', label: 'Группа', tone: 'accent' },
      school_enrollment: { icon: 'book', label: 'Ученик в группе', tone: 'card' },
      school_lesson: { icon: 'calendar', label: 'Занятие', tone: 'card' },
      school_charge: { icon: 'cash', label: 'Начисление', tone: 'in' },
      school_settings: { icon: 'settings', label: 'Настройки учёбы', tone: 'muted' },
    },
  },
};
