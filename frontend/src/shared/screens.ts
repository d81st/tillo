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
  /** Строки кассы модуля (наличные и карта): в отчёте, на странице смены и при сдаче смены */
  cashLines?: CashLine[];
  /** Модуль принимает деньги, если включён один из этих модулей: в отчёте показываются кассы и выручка */
  sellsWith?: ModuleKey[];
  /** Части отчёта: строки направлений, метрики, долги, свои карточки; подписи и колонки выгрузки */
  report?: ReportScreen;
  /** Части смены: выручка направления, шапка открытой смены, запрет сдачи, прошлые смены, свой отчёт смены */
  shift?: ShiftScreen;
  /** Карточка клиента: разделы «Подробно» и действия (брони клуба, краска и фото салона) */
  customer?: CustomerScreen;
  /** Пульт: главная панель (зал), плитки, панели, пункты «Требует внимания», доли выручки */
  pult?: PultScreen;
  /** Куда ещё можно отправить продажу бара, кроме кассы (на занятый стол — оплата при закрытии) */
  saleHolders?: SaleHolderScreen[];
  /** Свои действия в меню товара в «Баре» (кафе: варианты и добавки) */
  productActions?: ProductAction[];
}

/** Что модуль может узнать о человеке у экрана */
export type AccessCtx = SettingsCtx;

/** Пункт «Требует внимания» */
export interface AlertItem {
  id: string;
  tone: 'danger' | 'warning' | 'info';
  title: string;
  sub?: string;
  action: string;
  run: () => void;
}

/** Что пульт даёт своим частям */
export interface PultCtx {
  /** Тикает раз в 5 секунд */
  now: number;
  desktop: boolean;
  /** Рабочий день: с открытия до закрытия (мс) */
  window: { from: number; to: number };
  /** Растёт, когда пульт просят обновить: части с данными перезапрашивают их */
  refreshKey: number;
  /** Открыть объект в главной панели (стол из «Требует внимания»); на телефоне — перейти на её вкладку */
  open(target: string, id: number): void;
  /** Что главная панель должна открыть */
  request: { target: string; id: number; n: number } | null;
  requestHandled(): void;
}

export interface PultPart<P = PultCtx> {
  order: number;
  /** Показать ли часть; по умолчанию — модуль включён */
  when?(c: AccessCtx, on: boolean): boolean;
  load: PartLoader<P>;
}

export interface PultScreen {
  /** Выручка модуля входит в «Выручку сегодня» сводки: на пульте показываются выручка, деньги и часы */
  sells?: boolean;
  /** Главная панель в широкой колонке (зал клуба); на телефоне — своя первая вкладка */
  main?: PultPart & { tab(summary: Summary | null): { label: string; count?: string } };
  /** Плитки в ряду показателей после «В кассе» (i — номер плитки для анимации) */
  kpis?: PultPart<PultCtx & { i: number }>;
  /** Панели: top — под показателями (салон сегодня), lower — в начале нижней сетки (игры за день) */
  panels?: Array<PultPart & { slot: 'top' | 'lower' }>;
  /** Пункты «Требует внимания»: часть ничего не рисует, а сообщает пункты через report */
  alerts?: PultPart<PultCtx & { report(items: AlertItem[]): void }>;
  /** Доля выручки в «Деньгах сегодня» (полоса и подпись) */
  money?(r: Data, on: boolean): { label: string; value: number; color: string; show: boolean } | null;
}

/** Держатель продажи: продажа уходит на него (ref), оплата — позже вместе с ним */
export interface SaleHolderScreen {
  type: string;
  module?: ModuleKey;
  icon: IconName;
  /** Кнопка продажи на держателя («На стол») */
  action: string;
  /** Подсказка, когда держателей сейчас нет */
  empty: string;
  /** Кто может принять продажу прямо сейчас (занятые столы): id — ref_id, label — пункт выбора, done — сообщение */
  list(): Promise<Array<{ id: number; label: string; sub: string; done: string }>>;
}

/** Действие в меню товара (для управляющего) */
export interface ProductAction {
  key: string;
  module?: ModuleKey;
  icon: IconName;
  label(p: Data): string;
  load: PartLoader<{ product: Data; onClose: () => void; onDone: () => void }>;
}

/** Строка кассы: сумма из ответа сервера по строке (cash[channel], card[channel]) */
export interface CashLine {
  channel: string;
  /** Место среди строк: бар ядра — 30 */
  order: number;
  /** Строка видна при включённом модуле и нулём; без модуля — только если сумма не ноль */
  module?: ModuleKey;
  /** Раскрытие строки в отчёте (?source=); без него строка не раскрывается */
  source?: string;
  /** Подпись в отчёте */
  label: string;
  /** Подпись на карте смены, если короче */
  shiftLabel?: string;
  /** Подпись в движении наличных смены («+ …»), если длиннее */
  cashLabel?: string;
}

export type PartLoader<P> = () => Promise<{ default: ComponentType<P> }>;

/* Отчёт и смена приходят с сервера с полями частей отраслей — у ядра для них нет типов */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = any;

export interface ReportPartProps {
  r: Data;
  query: string;
}

/** Строка отчёта: с details раскрывается до операций (?kind=…), без него — просто сумма */
export interface ReportLine {
  key: string;
  icon?: IconName;
  label: string;
  value: number;
  tone?: 'in' | 'out' | 'debt' | 'card';
  details?: string;
  sub?: boolean;
}

/** Строки модуля среди строк ядра; on — модуль включён (для старых данных строку можно показать и без него) */
export interface ReportLines {
  order: number;
  lines(r: Data, on: boolean): ReportLine[];
}

export interface ReportScreen {
  /** Строки «Выручки по направлениям»: зоны 10, номера 20, предоплата ядра 25, ПК-зал 30, обучение 40, турниры 50, салон 60; дальше продажи ядра */
  directions?: ReportLines;
  /** Строки «Новых долгов»: из сессий 10, из продаж ядра 20, вручную 30 */
  debts?: ReportLines;
  /** Плитки «Метрик» между средним чеком и маржой продаж (модуль включён) */
  metrics?(r: Data): Array<{ label: string; value: string }>;
  /**
   * Свои карточки: side — рядом с долгами (брони 10, долги ядра 20), main — в ленте (ядро: направления 10, расходы 20,
   * метрики 30, по дням 40, по часам 50, сотрудники 70, топ товаров 90, причины скидок 100). Код части грузится, только
   * если when() вернул true (по умолчанию — модуль включён)
   */
  parts?: Array<{ slot: 'side' | 'main'; order: number; when?(r: Data, on: boolean): boolean; load: PartLoader<ReportPartProps> }>;
  /** Значок у «Выручки по направлениям» («12 сесс.»; модуль включён) */
  badge?(r: Data): string | null;
  /** Начало подписи сотрудника в срезе «По сотрудникам» («3 сесс. · »; модуль включён) */
  employeeSub?(e: Data): string;
  /** Выгрузка CSV (модуль включён): свои колонки долгов, дней и сотрудников, свои таблицы */
  csv?: {
    debts?: Array<[string, (r: Data) => unknown]>;
    days?: Array<[string, (d: Data) => unknown]>;
    employees?: Array<[string, (e: Data) => unknown]>;
    rows?(r: Data): unknown[][];
  };
}

/** Части смены; on — модуль включён */
export interface ShiftScreen {
  /** Выручка направления в итогах смены («время 120 000»): номера 10, турниры 20, услуги 30, время 40; продажи ядра — последними */
  revenue?: { order: number; text(s: Data, on: boolean): string | null };
  /** Хвост шапки открытой смены (« · 3 сесс. · 2 ч») */
  header?(s: Data, on: boolean): string | null;
  /** Хвост строки прошлой смены на телефоне (« · 3 сесс.») */
  pastSub?(r: Data, on: boolean): string | null;
  /** Строки в раскрытой прошлой смене */
  pastRows?(r: Data, on: boolean): Array<[string, string]>;
  /** Что мешает сдать смену (идут сессии): текст и куда перейти */
  closeBlock?(s: Data): { text: string; to: string; button: string } | null;
  /** Подсказка у закрытой смены для того, кто может её открыть (модуль включён) */
  openHint?: string;
  /** Свой отчёт смены (по точкам, кто открывал время) — в открытой смене и в окне прошлой */
  report?: { when(s: Data, on: boolean): boolean; load: PartLoader<{ s: Data }> };
}

export interface CustomerScreen {
  /** Разделы листа «Подробно о клиенте» между поручителем и данными: брони 10, визиты 20 */
  sections?: Array<{ order: number; module?: ModuleKey; load: PartLoader<{ detail: Data }> }>;
  /** Плитки действий после «Истории долгов» и лист, который они открывают */
  actions?: Array<{ key: string; module?: ModuleKey; icon: IconName; label: string; sub: string; title: string; load: PartLoader<{ customerId: number }> }>;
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
