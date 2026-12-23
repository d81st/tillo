import type { ScreenModule } from '@/shared/screens';
import { formatUZS, plural } from '@/shared/format';
import { solidPage } from '@/solid/page';

const PERMS = ['hotel.manage', 'hotel.pay', 'reports.view'] as const;

/** Гостиница */
export const hotelScreen: ScreenModule = {
  module: 'hotel',
  pages: [{ path: '/hotel', load: solidPage(() => import('./hotel.page.solid')), module: 'hotel', perms: [...PERMS], title: 'Гостиница' }],
  nav: [{ to: '/hotel', label: 'Гостиница', icon: 'moon', module: 'hotel', perms: [...PERMS], group: 'work', order: 70, tab: { order: 70 } }],
  customerPerms: ['hotel.manage', 'hotel.pay'],
  sellsWith: ['hotel'],
  cashLines: [{ channel: 'rooms', order: 40, source: 'stay', label: 'Номера, доплата при выезде' }],
  report: {
    csv: { days: [['Номера', (d) => d.revenue]] },
    directions: {
      order: 20,
      lines: (r) => {
        const n = r.directions.staysCount ?? 0;
        return (r.directions.roomsRevenue ?? 0) > 0
          ? [{ key: 'rooms', icon: 'moon', label: `Номера — ${n} ${plural(n, 'выезд', 'выезда', 'выездов')}`, value: r.directions.roomsRevenue, tone: 'in' }]
          : [];
      },
    },
  },
  pult: { sells: true, money: (r) => ({ label: 'Номера', value: r.directions.roomsRevenue ?? 0, color: 'bg-[var(--muted)]', show: (r.directions.roomsRevenue ?? 0) > 0 }) },
  shift: { revenue: { order: 10, text: (s) => (s.roomsRevenue ? `номера ${formatUZS(s.roomsRevenue)}` : null) } },
  audit: {
    actions: {
      'hotel.room': 'Новый номер гостиницы',
      'hotel.prepay': 'Предоплата за проживание',
      'hotel.checkout': 'Выезд гостя',
      'hotel.unpay': 'Оплата выезда отменена',
      'hotel.return': 'Гость возвращён в номер',
      'hotel.cancel': 'Бронь номера отменена',
      'hotel.charge_remove': 'Убран товар из счёта номера',
    },
    kinds: {
      hotel_room: { icon: 'moon', label: 'Номер', tone: 'accent' },
      hotel_stay: { icon: 'moon', label: 'Проживание', tone: 'card' },
    },
  },
  staff: {
    perms: [
      { perm: 'hotel.manage', label: 'Номера и заезд', desc: 'Заводить номера, бронировать и заселять гостей', on: 'Администратор селит гостя в 204 с 12 по 15 мая.', off: 'Номера и брони не ведёт.', group: 'Магазин и доставка', groupOrder: 60, order: 40 },
      { perm: 'hotel.pay', label: 'Оплата проживания', desc: 'Принять оплату ночей в общую кассу при выезде', on: 'Гость выезжает — кассир принимает оплату за ночи, номер становится на уборку.', off: 'Выезд с оплатой делает кассир.', group: 'Магазин и доставка', groupOrder: 60, order: 50 },
      { perm: 'hotel.void', label: 'Отмена оплаты выезда', desc: 'Вернуть деньги за выезд этой смены: ошиблись способом или суммой, забыли мини-бар', on: 'Кассир пробил карту вместо наличных — администратор отменяет оплату, и счёт принимают заново.', off: 'Оплаченный выезд не меняет — зовёт администратора.', group: 'Магазин и доставка', groupOrder: 60, order: 55 },
    ],
  },
};
