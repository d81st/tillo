/**
 * Единый каталог направлений Tillo — реестр модулей. Сервер и интерфейс читают этот файл.
 * Каждый модуль описывает себя сам (`<папка модуля>/<модуль>.manifest.ts`: ключ, подпись, связи, права
 * и роли по умолчанию); новый модуль добавляется сюда одной строкой. Ядро берёт отраслевое только отсюда.
 *
 * kind: 'direction' — целая отрасль (точки, кафе, салон, гостиница, магазин): внутри бизнеса — только те,
 * что бывают в одном заведении с одной кассой (INDUSTRY_LIST.directions), остальное — отдельный бизнес.
 * kind: 'tool' — инструмент (долги, бот, брони, смены, расходы, склад, доставка): включается в любом бизнесе.
 */

import { CORE_PERMISSIONS } from './core.manifest.js';
import type { PermissionSpec, StaffRole } from './manifest.js';
import { BOOKINGS_MODULE } from '../../../../modules/club/bookings/bookings.manifest.js';
import { CAFE_MODULE } from '../../../../modules/cafe/cafe.manifest.js';
import { DEBTS_MODULE } from '../core/debts/debts.manifest.js';
import { DELIVERY_MODULE } from '../../../../modules/delivery/delivery.manifest.js';
import { EXPENSES_MODULE } from '../../../../modules/expenses/expenses.manifest.js';
import { HOTEL_MODULE } from '../../../../modules/hotel/hotel.manifest.js';
import { BAR_MODULE } from '../core/sales/bar.manifest.js';
import { PCHALL_MODULE } from '../../../../modules/pchall/pchall.manifest.js';
import { SALON_MODULE } from '../../../../modules/salon/salon.manifest.js';
import { SCHOOL_MODULE } from '../../../../modules/school/school.manifest.js';
import { SHIFTS_MODULE } from '../../../../modules/shifts/shifts.manifest.js';
import { SHOP_MODULE } from '../../../../modules/shop/shop.manifest.js';
import { STATIONS_MODULE } from '../../../../modules/club/stations/stations.manifest.js';
import { TELEGRAM_MODULE } from '../core/telegram/telegram.manifest.js';
import { EXPERTISE_MODULE } from '../../../../modules/expertise/expertise.manifest.js';

/** Модули в порядке показа при выборе (плитки настроек) */
export const DIRECTIONS = [
  DEBTS_MODULE,
  TELEGRAM_MODULE,
  CAFE_MODULE,
  SALON_MODULE,
  STATIONS_MODULE,
  PCHALL_MODULE,
  BOOKINGS_MODULE,
  BAR_MODULE,
  SHOP_MODULE,
  DELIVERY_MODULE,
  HOTEL_MODULE,
  SCHOOL_MODULE,
  EXPERTISE_MODULE,
  SHIFTS_MODULE,
  EXPENSES_MODULE,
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
  { value: 'game_club', sphere: 'entertainment', label: 'Игровой клуб', desc: 'Приставки, бильярд и VR по времени, бар, брони', icon: 'gamepad', modules: ['stations', 'bar', 'shifts', 'expenses'], directions: ['stations', 'cafe', 'pchall'] },
  // Компьютеры на сайте не заводятся: время на ПК ведёт приложение Tillo на самих компьютерах (карточка «ПК-зал» в «Точках»)
  { value: 'pc_club', sphere: 'entertainment', label: 'ПК-клуб', desc: 'Компьютеры по времени — через приложение Tillo на ПК; бар, смены, долги', icon: 'pc', modules: ['pchall', 'stations', 'bar', 'shifts', 'expenses'], directions: ['stations', 'cafe', 'pchall'] },
  { value: 'billiard', sphere: 'entertainment', label: 'Бильярд', desc: 'Столы по времени, бар, брони', icon: 'billiard', modules: ['stations', 'bar', 'shifts', 'expenses'], directions: ['stations', 'cafe'] },
  { value: 'cafe', sphere: 'food', label: 'Кафе / ресторан', desc: 'Столы, заказы официантов с телефона, экран кухни, счёт через кассу', icon: 'cup', modules: ['cafe', 'bar', 'shifts', 'expenses', 'debts'], directions: ['cafe', 'shop'] },
  { value: 'shop', sphere: 'retail', label: 'Магазин', desc: 'Касса, склад и интернет-заказы из того же каталога', icon: 'store', modules: ['bar', 'shop', 'shifts', 'expenses', 'debts'], directions: ['shop'] },
  { value: 'salon', sphere: 'services', label: 'Салон / парикмахерская', desc: 'Мастера, услуги, запись и живая очередь, товары', icon: 'scissors', modules: ['salon', 'bar', 'shifts', 'expenses'], directions: ['salon'] },
  { value: 'school', sphere: 'education', label: 'Учебный центр', desc: 'Курсы и группы, расписание, оплата за месяц, посещаемость, процент учителю', icon: 'book', modules: ['school', 'shifts', 'expenses'], directions: ['school'] },
  { value: 'hotel', sphere: 'lodging', label: 'Гостиница', desc: 'Номера, заезд и выезд, оплата ночей в общую кассу', icon: 'moon', modules: ['hotel', 'shifts', 'expenses'], directions: ['hotel', 'cafe'] },
  { value: 'expertise', sphere: 'services', label: 'Автоэкспертиза', desc: 'Дела автоэкспертизы: автомобиль, эксперт, статусы, оплата заключения в общую кассу', icon: 'scan', modules: ['expertise', 'shifts', 'expenses', 'debts'], directions: ['expertise'] },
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

/* ---------- Права: ядро + модули ---------- */

/** Все права Tillo: ядра и включённых в каталог модулей — с ролями по умолчанию */
export const PERMISSION_SPECS: readonly PermissionSpec[] = [...CORE_PERMISSIONS, ...DIRECTIONS.flatMap((d): readonly PermissionSpec[] => d.permissions)];

export type Permission = (typeof CORE_PERMISSIONS)[number]['key'] | (typeof DIRECTIONS)[number]['permissions'][number]['key'];

/** Список ключей прав (для проверки ввода: z.enum) */
export const PERMISSIONS = PERMISSION_SPECS.map((p) => p.key) as unknown as readonly [Permission, ...Permission[]];

/** Права роли по умолчанию — из того, что объявили ядро и модули */
export function rolePermissions(role: StaffRole): Permission[] {
  return PERMISSION_SPECS.filter((p) => p.roles.includes(role)).map((p) => p.key as Permission);
}

/** Право → модуль, без которого оно не действует (выключили модуль — право погасло) */
export const PERM_MODULE = Object.fromEntries(
  DIRECTIONS.flatMap((d) => (d.permissions as readonly PermissionSpec[]).filter((p) => p.gated !== false).map((p) => [p.key, d.key])),
) as Partial<Record<Permission, ModuleKey>>;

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
