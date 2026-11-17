/**
 * Единый каталог направлений Tillo. Сервер и интерфейс читают этот файл.
 * Новый модуль добавляется сюда: ключ, подпись, связи и права.
 *
 * kind: 'direction' — целая отрасль (точки, кафе, салон, гостиница, магазин): внутри бизнеса — только те,
 * что бывают в одном заведении с одной кассой (INDUSTRY_LIST.directions), остальное — отдельный бизнес.
 * kind: 'tool' — инструмент (долги, бот, брони, смены, расходы, склад, доставка): включается в любом бизнесе.
 */

export const DIRECTIONS = [
  {
    key: 'debts',
    kind: 'tool',
    label: 'Долги',
    description: 'Запись в долг, лимиты и уровни доверия, кредитная история, «Позвонить», утверждение погашений',
    icon: 'debt',
    requires: [],
    permissions: ['debts.manage', 'debts.approve'],
  },
  {
    key: 'telegram',
    kind: 'tool',
    label: 'Telegram-бот для клиентов',
    description: 'Клиент видит свой долг и историю, получает напоминания',
    icon: 'send',
    requires: ['debts'],
    permissions: [],
  },
  {
    key: 'cafe',
    kind: 'direction',
    label: 'Кафе',
    description: 'Столы зала, заказы официантов, экран кухни, счёт через кассу смены',
    icon: 'cup',
    requires: ['bar'],
    permissions: ['orders.manage', 'orders.pay', 'kitchen.view', 'tables.manage'],
  },
  {
    key: 'salon',
    kind: 'direction',
    label: 'Салон',
    description: 'Мастера и услуги, запись по времени и живая очередь, процент мастеру',
    icon: 'scissors',
    requires: [],
    permissions: ['visits.manage', 'visits.own', 'visits.pay', 'services.manage'],
  },
  {
    key: 'stations',
    kind: 'direction',
    label: 'Точки',
    description: 'Столы и приставки с таймерами, тарифы, пакеты, история сессий',
    icon: 'grid',
    requires: [],
    permissions: ['tournaments.manage'],
  },
  {
    key: 'bookings',
    kind: 'tool',
    label: 'Бронирование',
    description: 'Бронь точек на время: расписание дня, «Клиент пришёл», неявки',
    icon: 'calendar',
    requires: ['stations'],
    permissions: ['bookings.manage'],
  },
  {
    key: 'bar',
    kind: 'tool',
    label: 'Каталог и склад',
    description: 'Общие товары: касса, кафе и интернет-магазин продают отсюда',
    icon: 'cup',
    requires: [],
    permissions: ['bar.sell', 'sales.refund'],
  },
  {
    key: 'shop',
    kind: 'direction',
    label: 'Интернет-магазин',
    description: 'Заказы из каталога: самовывоз или доставка. Оплата идёт в общую кассу',
    icon: 'store',
    requires: ['bar'],
    permissions: ['shop.manage', 'shop.pay'],
  },
  {
    key: 'delivery',
    kind: 'tool',
    label: 'Доставка',
    description: 'Курьер ведёт заказы магазина с адресом: готов, в пути, вручили',
    icon: 'truck',
    requires: ['shop'],
    permissions: ['delivery.manage'],
  },
  {
    key: 'hotel',
    kind: 'direction',
    label: 'Гостиница',
    description: 'Номера и ночи. Гость в общей базе, оплата в общую кассу, выручка отдельно от бара',
    icon: 'moon',
    requires: [],
    permissions: ['hotel.manage', 'hotel.pay'],
  },
  {
    key: 'school',
    kind: 'direction',
    label: 'Учебный центр',
    description: 'Курсы и группы, расписание, оплата за месяц, посещаемость, оплата учителю',
    icon: 'book',
    requires: [],
    permissions: ['school.manage', 'school.pay', 'school.own', 'school.refund'],
  },
  {
    key: 'shifts',
    kind: 'tool',
    label: 'Смены и касса',
    description: 'Открытие и сдача смены, сверка наличных. Без модуля деньги принимаются без смены',
    icon: 'shift',
    requires: [],
    permissions: [],
  },
  {
    key: 'expenses',
    kind: 'tool',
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

/**
 * Сферы — уровень над отраслью: чем бизнес занимается и на чём зарабатывает. Сфера ничего не включает и не
 * запрещает (это делают направления отрасли) — она группирует отрасли при выборе вида бизнеса и у администратора
 * системы. Сферы без отраслей (soon) записаны заранее: новая отрасль добавляется одной строкой в INDUSTRY_LIST.
 */
export const SPHERE_LIST = [
  { key: 'entertainment', label: 'Развлечения', earns: 'время на точке', soon: false },
  { key: 'food', label: 'Общепит', earns: 'заказы за столом', soon: false },
  { key: 'retail', label: 'Торговля', earns: 'товары', soon: false },
  { key: 'services', label: 'Услуги', earns: 'запись к мастеру', soon: false },
  { key: 'lodging', label: 'Проживание', earns: 'ночи', soon: false },
  { key: 'education', label: 'Образование', earns: 'оплата за месяц', soon: false },
  { key: 'health', label: 'Здравоохранение', earns: 'запись к врачу, карта пациента', soon: true },
  { key: 'warehouse', label: 'Склад и производство', earns: 'хранение и выпуск', soon: true },
] as const;

export type Sphere = (typeof SPHERE_LIST)[number]['key'];

export const INDUSTRY_LIST = [
  { value: 'game_club', sphere: 'entertainment', label: 'Игровой клуб', desc: 'Приставки, бильярд и VR по времени, бар, брони', icon: 'gamepad', modules: ['stations', 'bar', 'shifts', 'expenses'], directions: ['stations', 'cafe'] },
  // Компьютеры на сайте не заводятся: время на ПК ведёт приложение Tillo на самих компьютерах (карточка «ПК-зал» в «Точках»)
  { value: 'pc_club', sphere: 'entertainment', label: 'ПК-клуб', desc: 'Компьютеры по времени — через приложение Tillo на ПК; бар, смены, долги', icon: 'pc', modules: ['stations', 'bar', 'shifts', 'expenses'], directions: ['stations', 'cafe'] },
  { value: 'billiard', sphere: 'entertainment', label: 'Бильярд', desc: 'Столы по времени, бар, брони', icon: 'billiard', modules: ['stations', 'bar', 'shifts', 'expenses'], directions: ['stations', 'cafe'] },
  { value: 'cafe', sphere: 'food', label: 'Кафе / ресторан', desc: 'Столы, заказы официантов с телефона, экран кухни, счёт через кассу', icon: 'cup', modules: ['cafe', 'bar', 'shifts', 'expenses', 'debts'], directions: ['cafe', 'shop'] },
  { value: 'shop', sphere: 'retail', label: 'Магазин', desc: 'Касса, склад и интернет-заказы из того же каталога', icon: 'store', modules: ['bar', 'shop', 'shifts', 'expenses', 'debts'], directions: ['shop'] },
  { value: 'salon', sphere: 'services', label: 'Салон / парикмахерская', desc: 'Мастера, услуги, запись и живая очередь, товары', icon: 'scissors', modules: ['salon', 'bar', 'shifts', 'expenses'], directions: ['salon'] },
  { value: 'school', sphere: 'education', label: 'Учебный центр', desc: 'Курсы и группы, расписание, оплата за месяц, посещаемость, процент учителю', icon: 'book', modules: ['school', 'shifts', 'expenses'], directions: ['school'] },
  { value: 'hotel', sphere: 'lodging', label: 'Гостиница', desc: 'Номера, заезд и выезд, оплата ночей в общую кассу', icon: 'moon', modules: ['hotel', 'shifts', 'expenses'], directions: ['hotel', 'cafe'] },
] as const satisfies ReadonlyArray<{ sphere: Sphere; [k: string]: unknown }>;

export type Industry = (typeof INDUSTRY_LIST)[number]['value'];

/** Сфера отрасли; неизвестная отрасль — как у игрового клуба (значение по умолчанию в базе) */
export function sphereOf(industry: string): Sphere {
  return INDUSTRY_LIST.find((i) => i.value === industry)?.sphere ?? INDUSTRY_LIST[0].sphere;
}

export const SPHERE_LABELS = Object.fromEntries(SPHERE_LIST.map((s) => [s.key, s.label])) as Record<Sphere, string>;

/** Направления, которые можно включить внутри бизнеса этой отрасли: основное и то, что бывает с ним в одном заведении */
export function allowedDirections(industry: string): readonly string[] {
  return INDUSTRY_LIST.find((i) => i.value === industry)?.directions ?? INDUSTRY_LIST[0].directions;
}

/** Направление (целая отрасль), которое в этом бизнесе включить нельзя — для него нужен отдельный бизнес */
export function needsOwnBusiness(industry: string, module: string): boolean {
  const d = DIRECTIONS.find((x) => x.key === module);
  return !!d && d.kind === 'direction' && !allowedDirections(industry).includes(module);
}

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

/**
 * Общие функции группы бизнесов — «интерфейсы связи». Бизнесы одного владельца по умолчанию отдельные;
 * объединённые в группу получают только те общие функции, которые поддерживают ВСЕ бизнесы группы
 * (needsModules — модули, которые должны быть включены у каждого; requires — без каких общих функций не работает).
 * ready: false — функция подготовлена, но ещё не подключена.
 */
export const GROUP_SHARES = [
  {
    key: 'report',
    label: 'Общий отчёт',
    description: 'Выручка, прибыль, касса и долги каждого бизнеса группы и общий итог',
    needsModules: [],
    requires: [],
    always: true,
    ready: true,
  },
  {
    key: 'customers',
    label: 'Общие клиенты',
    description: 'Один телефон — один клиент во всех бизнесах группы. Стоп-лист общий, долги и лимиты — у каждого бизнеса свои',
    needsModules: [],
    requires: [],
    always: false,
    ready: true,
  },
  {
    key: 'loyalty',
    label: 'Общие баллы',
    description: 'Баллы копятся и тратятся во всех бизнесах группы по одним правилам (по телефону клиента)',
    needsModules: [],
    requires: ['customers'],
    always: false,
    ready: true,
  },
  {
    key: 'catalog',
    label: 'Общий каталог',
    description: 'Общие карточки товаров: название, штрихкод, ИКПУ, цена (бизнес может поставить свою). Остатки и закупки — у каждого свои',
    needsModules: ['bar'],
    requires: [],
    always: false,
    ready: true,
  },
] as const;

export type GroupShareKey = Exclude<(typeof GROUP_SHARES)[number]['key'], 'report'>;
export const GROUP_SHARE_KEYS = ['customers', 'loyalty', 'catalog'] as const;

/** Почему общую функцию нельзя включить в группе этих бизнесов; null — можно */
export function shareBlocker(
  key: string,
  businesses: ReadonlyArray<{ name: string; modules: readonly string[] }>,
  shares: readonly string[],
): string | null {
  const s = GROUP_SHARES.find((x) => x.key === key);
  if (!s) return 'Такой общей функции нет';
  if (!s.ready) return 'Скоро';
  for (const r of s.requires) {
    if (!shares.includes(r)) return `Сначала включите «${GROUP_SHARES.find((x) => x.key === r)?.label ?? r}»`;
  }
  for (const m of s.needsModules) {
    const miss = businesses.find((b) => !b.modules.includes(m));
    if (miss) return `У «${miss.name}» нет модуля «${MODULE_LABELS[m as ModuleKey] ?? m}»`;
  }
  return null;
}
