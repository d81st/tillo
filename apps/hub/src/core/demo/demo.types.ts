/** Демо-бизнес для показа владельцам (учебник, глава 34): сценарий отрасли и набор, которым сценарий его наполняет */

/** Кто действует в демо: владелец, администратор и кассир демо-бизнеса */
export type DemoRole = 'owner' | 'admin' | 'cashier';

export interface DemoKit {
  businessId: number;
  /** Сколько дней истории наполнять (на показ — 30; в проверках — меньше) */
  days: number;
  /** Серверная функция от имени сотрудника демо-бизнеса — тот же путь, что у экрана: 'club/sessions/start' */
  fn<T = unknown>(as: DemoRole, path: string, input?: unknown): Promise<T>;
  /** Адрес сервера не через функции (касса ПК-клуба: /api/club-app/…) — с заголовками */
  http<T = unknown>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, headers?: Record<string, string>): Promise<T>;
  /** Запрос к базе в системном режиме — только по строкам демо-бизнеса (правка времени начала и т. п.) */
  sql<T extends Record<string, unknown> = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  /**
   * Всё, что сделано внутри fill, переносится в прошлое: на daysAgo дней назад к часу hhmm по времени бизнеса.
   * Так история месяца пишется теми же функциями, что у кассира, а не прямыми вставками в базу
   */
  at(daysAgo: number, hhmm: string, fill: () => Promise<void>): Promise<void>;
  /** Сегодняшнее число месяца по времени бизнеса (аренда — первого числа) */
  dayOfMonth(): number;
  /** Который сейчас час по времени бизнеса — в минутах от полуночи (сегодняшний день демо строится до «сейчас») */
  nowMinutes(): number;
  /** Случайные числа с постоянным зерном: демо одного вида каждый раз похоже */
  int(min: number, max: number): number;
  pick<T>(list: readonly T[]): T;
  chance(p: number): boolean;
  /** Сколько готово (0…1) — видно у администратора системы */
  progress(done: number): void;
}

/** Сценарий отрасли: модуль описывает, каким бизнес будет на показе, и наполняет его */
export interface DemoScenario {
  kind: string;
  /** Как назвать в списке и в бизнесе: «Игровой клуб: PlayStation и бильярд» */
  title: string;
  businessName: string;
  industry: string;
  modules: readonly string[];
  build(kit: DemoKit): Promise<void>;
  /** Раз в минуту, пока демо есть: то, что у настоящего бизнеса приходит само (касса ПК-клуба — «на связи») */
  tick?(businessIds: number[]): Promise<void>;
}
