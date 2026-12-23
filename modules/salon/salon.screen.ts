import type { ScreenModule } from '@/shared/screens';
import { solidPage } from '@/solid/page';
import { formatUZS, plural } from '@/shared/format';
import { activityPaid } from '@/shared/activity';

/** Салон: записи; мастер сразу попадает в свои записи */
export const salonScreen: ScreenModule = {
  module: 'salon',
  pages: [{ path: '/salon', load: solidPage(() => import('./salon.page.solid')), module: 'salon', title: 'Записи' }],
  nav: [{ to: '/salon', label: 'Записи', icon: 'scissors', module: 'salon', group: 'work', order: 30, tab: { order: 30 } }],
  home: (u) => (u.role === 'master' ? '/salon' : null),
  customerPerms: ['visits.manage', 'visits.pay'],
  settingsTabs: [
    { value: 'services', label: 'Услуги', order: 40, visible: (c) => c.canAny('services.manage') && c.hasModule('salon'), load: () => import('./components/ServicesTab.solid') },
  ],
  sellsWith: ['salon'],
  discounts: true,
  cashLines: [{ channel: 'services', order: 20, module: 'salon', label: 'Салон', cashLabel: 'Салон (услуги и товары визитов)' }],
  report: {
    directions: {
      order: 60,
      lines: (r) => {
        const n = r.directions.visitsCount ?? 0;
        return (r.directions.servicesRevenue ?? 0) > 0
          ? [{ key: 'services', icon: 'scissors', label: `Услуги салона — ${n} ${plural(n, 'визит', 'визита', 'визитов')}`, value: r.directions.servicesRevenue, tone: 'in' }]
          : [];
      },
    },
    csv: { days: [['Услуги', (d) => d.revenue]] },
    parts: [{ slot: 'main', order: 80, load: () => import('./components/SalonMastersCard.solid') }],
  },
  pult: {
    sells: true,
    panels: [{ slot: 'top', order: 10, when: (c, on) => on && c.canAny('visits.manage', 'visits.own'), load: () => import('./components/SalonPultPanel.solid') }],
    money: (r) => ({ label: 'Услуги', value: r.directions.servicesRevenue ?? 0, color: 'bg-pause', show: (r.directions.servicesRevenue ?? 0) > 0 }),
  },
  activity: {
    visit_online: (r) => ({ title: 'Запись из Telegram', detail: [r.client, r.place].filter(Boolean).join(' · '), color: 'text-primary' }),
    visit_cancel: (r) => ({ title: 'Отмена записи', detail: [r.client, r.place].filter(Boolean).join(' · '), color: 'text-money-out' }),
    visit_paid: (r) => ({ title: 'Визит оплачен', detail: [r.place, activityPaid(r), r.client].filter(Boolean).join(' · '), color: 'text-money-in' }),
  },
  staff: {
    perms: [
      { perm: 'visits.manage', label: 'Запись и очередь', desc: 'Записывать клиентов ко всем мастерам, вести живую очередь, передавать клиента другому мастеру', on: 'Администратор салона записывает клиента к Азизу на 15:00 и ставит гостя без записи в очередь.', off: 'Запись ко всем мастерам недоступна — только свои клиенты, если есть право мастера.', group: 'Салон', groupOrder: 40, order: 10 },
      { perm: 'visits.own', label: 'Свои клиенты (мастер)', desc: 'Видеть свои записи и общую очередь, отмечать «начал / закончил», свой заработок', on: 'Мастер с телефона видит, кто к нему записан, и отмечает «начал» и «закончил».', off: 'Мастер не видит своих записей в приложении — всё ведёт администратор салона.', group: 'Салон', groupOrder: 40, order: 20 },
      { perm: 'visits.pay', label: 'Оплата визитов', desc: 'Принимать деньги за услуги; мастеру — только за своих клиентов', on: 'Мастер сам принимает оплату за стрижку, деньги идут в кассу смены.', off: 'Клиент платит на кассе — администратору или кассиру.', group: 'Салон', groupOrder: 40, order: 30 },
      { perm: 'visits.void', label: 'Отмена оплаты визита', desc: 'Вернуть деньги за визит этой смены: ошиблись суммой или способом, клиент недоволен', on: 'Кассир пробил карту вместо наличных — администратор отменяет оплату, и визит оплачивают заново.', off: 'Оплаченный визит не меняет — зовёт администратора.', group: 'Салон', groupOrder: 40, order: 35 },
      { perm: 'services.manage', label: 'Услуги и цены', desc: 'Справочник услуг, цены, длительность, процент мастеру', on: 'Может добавить услугу «Детская стрижка» за 40 000 и поменять процент мастеру.', off: 'Услуги и цены не меняет — работает по готовому прайсу.', group: 'Салон', groupOrder: 40, order: 40 },
    ],
    roles: [{ role: 'master', label: 'Мастер' }],
    fields: () => import('./components/SalonStaffFields.solid'),
  },
  shift: { revenue: { order: 30, text: (s) => (s.servicesRevenue ? `услуги ${formatUZS(s.servicesRevenue)}` : null) } },
  customer: {
    actions: [
      { key: 'color', module: 'salon', icon: 'camera', label: 'Краска и фото', sub: 'формула окрашивания и снимки', title: 'Краска и фото', load: () => import('./components/ClientHistory.solid') },
    ],
  },
  audit: {
    actions: {
      'visit.unpay': 'Оплата визита отменена',
      'salon_gift.sell': 'Продан подарочный сертификат',
      'salon_gift.cancel': 'Сертификат отменён',
      'salon_pass.sell': 'Продан абонемент салона',
      'salon_pass.cancel': 'Абонемент салона отменён',
      'service.materials': 'Расход материалов на услугу',
      'staff.master': 'Настройки мастера',
      'salon.settings': 'Настройки салона',
      'salon.schedule': 'График мастера',
      'salon.day_off': 'Выходной мастера',
      'salon.day_off_remove': 'Выходной отменён',
      'service.create': 'Новая услуга',
      'service.price_change': 'Изменение цены услуги',
      'visit.cancel': 'Запись отменена',
      'visit.discount': 'Скидка на визит',
      'visit.online_booking': 'Запись через Telegram',
      'visit.online_cancel': 'Клиент отменил запись в Telegram',
    },
    kinds: {
      visit: { icon: 'scissors', label: 'Запись', tone: 'card' },
      service: { icon: 'tag', label: 'Услуга', tone: 'accent' },
    },
  },
};
