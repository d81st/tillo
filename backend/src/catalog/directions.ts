/**
 * Единый каталог направлений Tillo. Сервер и интерфейс читают этот файл.
 * Новый модуль добавляется сюда: ключ, подпись, связи и права.
 */

export const DIRECTIONS = [
  {
    key: 'debts',
    label: 'Долги',
    description: 'Запись в долг, лимиты и уровни доверия, кредитная история, «Позвонить», утверждение погашений',
    icon: 'debt',
    requires: [],
    permissions: ['debts.manage', 'debts.approve'],
  },
  {
    key: 'telegram',
    label: 'Telegram-бот для клиентов',
    description: 'Клиент видит свой долг и историю, получает напоминания',
    icon: 'send',
    requires: ['debts'],
    permissions: [],
  },
  {
    key: 'cafe',
    label: 'Кафе',
    description: 'Столы зала, заказы официантов, экран кухни, счёт через кассу смены',
    icon: 'cup',
    requires: ['bar'],
    permissions: ['orders.manage', 'orders.pay', 'kitchen.view', 'tables.manage'],
  },
  {
    key: 'salon',
    label: 'Салон',
    description: 'Мастера и услуги, запись по времени и живая очередь, процент мастеру',
    icon: 'scissors',
    requires: [],
    permissions: ['visits.manage', 'visits.own', 'visits.pay', 'services.manage'],
  },
  {
    key: 'stations',
    label: 'Точки',
    description: 'Столы и приставки с таймерами, тарифы, пакеты, история сессий',
    icon: 'grid',
    requires: [],
    permissions: ['tournaments.manage'],
  },
  {
    key: 'bookings',
    label: 'Бронирование',
    description: 'Бронь точек на время: расписание дня, «Клиент пришёл», неявки',
    icon: 'calendar',
    requires: ['stations'],
    permissions: ['bookings.manage'],
  },
  {
    key: 'bar',
    label: 'Каталог и склад',
    description: 'Общие товары: касса, кафе и интернет-магазин продают отсюда',
    icon: 'cup',
    requires: [],
    permissions: ['bar.sell', 'sales.refund'],
  },
  {
    key: 'shop',
    label: 'Интернет-магазин',
    description: 'Заказы из каталога: самовывоз или доставка. Оплата идёт в общую кассу',
    icon: 'store',
    requires: ['bar'],
    permissions: ['shop.manage', 'shop.pay'],
  },
  {
    key: 'delivery',
    label: 'Доставка',
    description: 'Курьер ведёт заказы магазина с адресом: готов, в пути, вручили',
    icon: 'truck',
    requires: ['shop'],
    permissions: ['delivery.manage'],
  },
  {
    key: 'hotel',
    label: 'Гостиница',
    description: 'Номера и ночи. Гость в общей базе, оплата в общую кассу, выручка отдельно от бара',
    icon: 'moon',
    requires: [],
    permissions: ['hotel.manage', 'hotel.pay'],
  },
  {
    key: 'shifts',
    label: 'Смены и касса',
    description: 'Открытие и сдача смены, сверка наличных. Без модуля деньги принимаются без смены',
    icon: 'shift',
    requires: [],
    permissions: [],
  },
  {
    key: 'expenses',
    label: 'Расходы',
    description: 'Закупки, зарплата, аренда — в отчётах и прибыли',
    icon: 'wallet',
    requires: [],
    permissions: ['expenses.manage'],
  },
] as const;

export type ModuleKey = (typeof DIRECTIONS)[number]['key'];
export type Direction = (typeof DIRECTIONS)[number];

/** Части, которые есть у каждого бизнеса и не выключаются */
export const ALWAYS_ON = [
  { label: 'Клиенты', description: 'Клиентская база: имя, телефон, заметки, визиты', icon: 'book' },
  { label: 'Оплата', description: 'Общая касса: наличные, карта и долг для всех направлений', icon: 'wallet' },
  { label: 'Сотрудники', description: 'Роли, права, лимиты скидок и списаний', icon: 'users' },
  { label: 'Отчёты', description: 'Деньги по каналам, выручка', icon: 'chart' },
  { label: 'Аудит', description: 'Кто, что и когда изменил', icon: 'shield' },
  { label: 'Настройки', description: 'Клуб, модули, тарифы', icon: 'settings' },
] as const;

export const INDUSTRY_LIST = [
  { value: 'game_club', label: 'Игровой клуб', desc: 'Приставки, бильярд и VR по времени, бар, брони', icon: 'gamepad', modules: ['stations', 'bar', 'shifts', 'expenses'] },
  { value: 'billiard', label: 'Бильярд', desc: 'Столы по времени, бар, брони', icon: 'billiard', modules: ['stations', 'bar', 'shifts', 'expenses'] },
  { value: 'salon', label: 'Салон / парикмахерская', desc: 'Мастера, услуги, запись и живая очередь, товары', icon: 'scissors', modules: ['salon', 'bar', 'shifts', 'expenses'] },
  { value: 'cafe', label: 'Кафе / ресторан', desc: 'Столы, заказы официантов с телефона, экран кухни, счёт через кассу', icon: 'cup', modules: ['cafe', 'bar', 'shifts', 'expenses', 'debts'] },
  { value: 'hotel', label: 'Гостиница', desc: 'Номера, заезд и выезд, оплата ночей в общую кассу', icon: 'moon', modules: ['hotel', 'shifts', 'expenses'] },
  { value: 'shop', label: 'Магазин', desc: 'Касса, склад и интернет-заказы из того же каталога', icon: 'store', modules: ['bar', 'shop', 'shifts', 'expenses', 'debts'] },
] as const;

export type Industry = (typeof INDUSTRY_LIST)[number]['value'];

function keysOf<T extends string>(values: readonly T[]): [T, ...T[]] {
  return [...values] as [T, ...T[]];
}

export const MODULES = keysOf(DIRECTIONS.map((d) => d.key));
export const INDUSTRIES = keysOf(INDUSTRY_LIST.map((i) => i.value));

export const MODULE_LABELS = Object.fromEntries(DIRECTIONS.map((d) => [d.key, d.label])) as Record<ModuleKey, string>;

export const MODULE_REQUIRES = Object.fromEntries(
  DIRECTIONS.filter((d) => d.requires.length > 0).map((d) => [d.key, [...d.requires]]),
) as Partial<Record<ModuleKey, ModuleKey[]>>;

export const PERM_MODULE = Object.fromEntries(
  DIRECTIONS.flatMap((d) => d.permissions.map((p) => [p, d.key])),
) as Record<string, ModuleKey>;
