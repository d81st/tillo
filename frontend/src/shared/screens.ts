import type { ComponentType } from 'react';
import type { IconName } from './icons';
import type { ModuleKey, Permission, Role, Summary, User } from './types';

/**
 * Экран модуля (ядро + модули, шаг 6): страницы, пункты меню, вкладки, заголовки, значки и строки сводки, которые
 * модуль приносит оболочке. Описание — лёгкий файл `<модуль>.screen.ts` без тяжёлых компонентов: страница грузится
 * лениво, только когда её открыли. Оболочка (app/) собирает всё из реестра и отраслей не знает. Подключение — app/modules.ts.
 */
export interface ScreenModule {
  /** Модуль-владелец */
  module: string;
  pages?: ScreenPage[];
  nav?: ScreenNav[];
  /** Куда сразу отправить сотрудника этой роли вместо пульта (мастер — в записи, повар — на кухню) */
  home?(user: User): string | null;
  /** Число на значке пункта меню: путь → что ждёт внимания */
  badges?: Record<string, (summary: Summary) => NavBadge | null>;
  /** Строка в боковой сводке «Коротко о клубе» (зал занят 3/8) */
  status?(summary: Summary): StatusLine | null;
  /** Каждое обновление сводки: сигнал «время вышло» и т. п. */
  onSummary?(summary: Summary, notify: (text: string) => void): void;
  /** Начало заголовка вкладки браузера, пока что-то требует внимания («⏰ PS 3») */
  tabTitle?(summary: Summary): string | null;
  /** С этими правами сотрудник работает с клиентами отрасли — ему открыт раздел «Клиенты» */
  customerPerms?: Permission[];
  /** Свои вкладки в «Настройках» (точки, тарифы, услуги, столы кафе) */
  settingsTabs?: SettingsTab[];
  /** Карточка модуля внутри чужой вкладки настроек (ПК-зал — во вкладке «Точки» клуба) */
  settingsCards?: SettingsCard[];
}

/** Что знает вкладка настроек о сотруднике */
export interface SettingsCtx {
  user: User | null;
  can(p: Permission): boolean;
  canAny(...p: Permission[]): boolean;
  hasModule(m: ModuleKey): boolean;
}

export interface SettingsTab {
  /** ?tab=<value> в адресе */
  value: string;
  label: string;
  /** Место среди вкладок: ядро — Клуб 10, Модули 20, Устройства 80, Оплата 81, Подписка 90, Аккаунт 100 */
  order: number;
  visible(ctx: SettingsCtx): boolean;
  load: PageLoader;
}

export interface SettingsCard {
  /** Вкладка, в конце которой показать карточку */
  tab: string;
  visible(ctx: SettingsCtx): boolean;
  load: PageLoader;
}

export type PageLoader = () => Promise<{ default: ComponentType }>;

export interface ScreenPage {
  path: string;
  load: PageLoader;
  /** Раздел модуля: при выключенном — «Модуль выключен» */
  module?: ModuleKey;
  /** Хотя бы одно право (функция — если список собирается из модулей) */
  perms?: Permission[] | (() => Permission[]);
  /** Без шапки и меню (пречек для печати, меню по QR) */
  bare?: boolean;
  /** Открывается и без входа (меню по QR, тестовая оплата) */
  public?: boolean;
  /** Заголовок раздела в шапке */
  title?: string;
}

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  perms?: Permission[];
  module?: ModuleKey;
  /** Не показывать этим ролям (мастеру салона пульт не нужен) */
  hideFor?: Role[];
  /** Только если у входа несколько бизнесов */
  multi?: boolean;
}

export type NavGroup = 'work' | 'money' | 'manage';

export interface ScreenNav extends NavItem {
  group: NavGroup;
  /** Место в меню (меньше — выше); ядро и модули — на одной шкале */
  order: number;
  /** Вкладка нижней панели на телефоне; свои подпись, права и роли, если отличаются от меню */
  tab?: { order: number; label?: string; perms?: Permission[]; hideFor?: Role[] };
  /** Добирать нижнюю панель, если вкладок меньше пяти */
  filler?: number;
}

export interface NavBadge {
  n: number;
  tone: 'danger' | 'warning' | 'accent';
}

export interface StatusLine {
  label: string;
  value: string;
  /** Полоска занятости 0…1 */
  progress?: number;
}

const list: ScreenModule[] = [];

export function registerScreen(s: ScreenModule): void {
  if (list.some((x) => x.module === s.module)) return;
  list.push(s);
}

export function screens(): readonly ScreenModule[] {
  return list;
}

export const NAV_TITLES: Record<NavGroup, string> = { work: 'Работа', money: 'Клиенты и деньги', manage: 'Управление' };
