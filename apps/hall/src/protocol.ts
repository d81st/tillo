import { z } from 'zod';

/**
 * Обмен между сервером зала (касса администратора) и программой на игровом компьютере.
 * Соединение — WebSocket в локальной сети клуба, сообщения — JSON с полем t (тип).
 *
 * Главная идея: касса присылает не команды «старт», «пауза», «продли», а ЖЕЛАЕМОЕ СОСТОЯНИЕ компьютера
 * целиком (state). Программа ПК приводит себя к нему и подтверждает. После обрыва связи достаточно прислать
 * состояние ещё раз — потерянная или пришедшая дважды команда ничего не ломает.
 *
 * Этот файл — образец и для программы ПК на C#: названия полей и типы должны совпадать.
 */

export const PROTOCOL_VERSION = 1;

/** Что должно быть на экране компьютера */
export const pcStateSchema = z.object({
  /** Клуб — для экрана блокировки */
  club: z.string(),
  /** Имя компьютера в зале: «ПК 7» */
  pcName: z.string(),
  /** Экран заблокирован. Во время идущей сессии — false */
  locked: z.boolean(),
  /** Компьютер на обслуживании: экран блокировки с пометкой, гость сесть не может */
  service: z.boolean(),
  session: z
    .object({
      /** Номер сессии в зале — он же уйдёт в облако */
      id: z.string(),
      guest: z.string(),
      /** Когда время закончится (мс, часы сервера зала). null — без лимита */
      endsAt: z.number().nullable(),
      /** Пауза: время стоит, экран закрыт. remainingMs — сколько останется после продолжения */
      paused: z.boolean(),
      remainingMs: z.number().nullable(),
      /** Гость с аккаунтом: он может закончить сам (logout) — несыгранное вернётся на баланс */
      account: z.boolean().default(false),
      /** Без лимита: сколько наиграно на этот момент (минут и сумов) — гость видит сумму на экране. null — время куплено заранее */
      spent: z.object({ minutes: z.number().int(), sum: z.number().int() }).nullable().default(null),
    })
    .nullable(),
  /**
   * ПИН выхода из программы на ПК — не сам ПИН, а проверочная запись (PBKDF2-SHA256): компьютер проверяет ПИН сам,
   * даже без связи с кассой. null — ПИН в кассе не задан
   */
  exitPin: z.object({ salt: z.string(), hash: z.string(), iter: z.number().int() }).nullable().default(null),
  /**
   * Очистка после гостя (в учётной записи гостя, которую создал установщик программы ПК): браузеры, загрузки,
   * мессенджеры — всегда. accounts — ещё и выход из игровых аккаунтов (Steam, Epic, Battle.net, Riot…);
   * выключают клубы, у которых игры на аккаунтах клуба. apps — закрыть игры и программы, запущенные за сессию
   */
  cleanup: z.object({ accounts: z.boolean(), apps: z.boolean().default(true) }).default({ accounts: true, apps: true }),
  /** Касса может попросить снимок экрана (Настройки → Клуб). Выключено — компьютер на запрос не отвечает снимком */
  screenshots: z.boolean().default(false),
  /**
   * Звук выключен из кассы: компьютер держит его выключенным (гость включил сам — выключает снова) до конца сессии
   * или пока касса не включит
   */
  muted: z.boolean().default(false),
  /**
   * Запуск только из списка: гость может запустить игры из списка, их лаунчеры (Steam, Epic) и разрешённые программы
   * (allowedApps — путь к программе или папке); остальное, запущенное за сессию, компьютер закрывает сразу
   */
  allowOnly: z.boolean().default(false),
  allowedApps: z.array(z.string()).default([]),
  /** Зона этого компьютера («General», «VIP-1»): на экране блокировки — табличка рядом с названием */
  zone: z.string().default(''),
  /**
   * Цены зоны для экрана блокировки: касса присылает готовые строки («1 час — 12 000 сум», «18:00–23:00 — 12 000 сум/час»,
   * «Ночь до 08:00 — 35 000 сум»); не больше восьми. Пусто — цены на экране не показываются
   */
  prices: z.array(z.object({ title: z.string().max(60), price: z.string().max(40) })).max(8).default([]),
  /** Часовой пояс клуба (минуты к UTC): по нему программа показывает время клуба, а не часы Windows, которые гость мог перевести */
  tzOffsetMin: z.number().int().min(-720).max(840).default(0),
  /** Выпуск программы ПК, который касса просит поставить: версия, размер, SHA-256 и подпись выпуска; null — ставить нечего */
  update: z.object({ version: z.string().max(20), size: z.number().int(), sha256: z.string().max(64), signature: z.string().max(200), auto: z.boolean().default(false) }).nullable().default(null),
  /** Бронь, которая держит свободный компьютер: кто, с какого и до какого часа (мс); null — не держит */
  reservation: z.object({ guest: z.string().max(80), from: z.number(), to: z.number() }).nullable().default(null),
  /** «Позвать администратора»: '' — не звали, 'wait' — позвали, ждём, 'coming' — администратор идёт (несколько секунд) */
  call: z.enum(['', 'wait', 'coming']).default(''),
  /**
   * Фирменный стиль клуба: цвет кнопок и знака (#rrggbb, под белую надпись) и отпечаток логотипа ('' — без логотипа; сам файл —
   * GET /api/pc-logo/<отпечаток>). null — обычный вид Tillo
   */
  brand: z.object({ accent: z.string().regex(/^#[0-9a-f]{6}$/), logo: z.string().regex(/^([0-9a-f]{16})?$/) }).nullable().default(null),
  /** Правила клуба для согласия гостя при первом входе; пусто — не показываем */
  rulesText: z.string().max(4000).default(''),
  /** Очищать экран входа, если гость ничего не делает столько секунд; 0 — не очищать */
  loginIdleSec: z.number().int().min(0).max(3600).default(60),
  /** Гасить монитор свободного ПК после столько минут простоя; 0 — не гасить */
  monitorOffMin: z.number().int().min(0).max(720).default(0),
  /**
   * Список игр на экране компьютера (игры его зоны). Компьютер сам проверяет, что установлено, и показывает гостю только это.
   * kind: steam — launch номер игры; epic — имя игры в Epic; exe — путь к программе, args — параметры
   */
  games: z
    .array(
      z.object({
        id: z.number().int(),
        name: z.string(),
        category: z.string(),
        kind: z.enum(['steam', 'epic', 'exe']),
        launch: z.string(),
        args: z.string(),
      }),
    )
    .default([]),
});
export type PcState = z.infer<typeof pcStateSchema>;

/* ============================== Компьютер → касса ============================== */

/**
 * Через что компьютер связан с кассой: кабель, Wi-Fi или другое. Программа определяет это сама по сетевому
 * адаптеру, через который идёт связь. По Wi-Fi касса компьютеры не принимает, пока администратор это не разрешит.
 * Старые версии программы не присылают — такие принимаются как раньше.
 */
const netKind = z.enum(['cable', 'wifi', 'other']).optional();
export type NetKind = 'cable' | 'wifi' | 'other';

/** Снимок экрана в base64 — не больше (≈ 750 КБ картинки); остальные сообщения короткие */
export const SHOT_MAX = 1_000_000;

/** Первое подключение: код из кассы меняется на постоянный ключ */
const pairMsg = z.object({
  t: z.literal('pair'),
  code: z.string().regex(/^\d{6}$/),
  machine: z.string().max(100).default(''),
  version: z.string().max(40).default(''),
  net: netKind,
});

/** Каждое следующее подключение: компьютер называет свой ключ */
const helloMsg = z.object({
  t: z.literal('hello'),
  key: z.string().min(20).max(100),
  machine: z.string().max(100).default(''),
  version: z.string().max(40).default(''),
  net: netKind,
});

/**
 * Железо компьютера: программа называет его один раз за подключение. Чего не узнала — пустая строка, 0 или пустой список.
 * ramMb — установленная память; диски — только внутренние, без флешек
 */
const hardwareSchema = z.object({
  cpu: z.string().max(100),
  gpu: z.string().max(200),
  ramMb: z.number().int().min(0),
  disks: z.array(z.object({ name: z.string().max(100), gb: z.number().int().min(0) })).max(16),
});
export type Hardware = z.infer<typeof hardwareSchema>;

/** Показания, раз в минуту: температуры видеокарты и самого горячего диска (°C; null — не измерить) и место на дисках */
const sensorsSchema = z.object({
  gpu: z.number().int().nullable(),
  disk: z.number().int().nullable(),
  volumes: z.array(z.object({ name: z.string().max(10), freeGb: z.number().int().min(0), gb: z.number().int().min(0) })).max(26),
});
export type Sensors = z.infer<typeof sensorsSchema>;

/** Раз в несколько секунд: что на компьютере на самом деле */
const statusMsg = z.object({
  t: z.literal('status'),
  locked: z.boolean(),
  /** Сессия, которую компьютер сейчас показывает */
  sessionId: z.string().nullable().default(null),
  /** Обновление программы ПК: staged — скачано и проверено, поставится при перезагрузке; failed — не вышло (error — почему); current — стоит нужная версия */
  // error: программа ПК (Protocol.cs) шлёт null, когда ошибки нет, — такие сообщения уже идут с компьютеров клубов
  update: z.object({ state: z.enum(['staged', 'failed', 'current']), version: z.string().max(20), error: z.string().max(200).nullish() }).nullable().optional(),
  /** Звук на компьютере: выключен ли и громкость 0–100. null — звукового устройства нет; старые версии не присылают */
  sound: z.object({ muted: z.boolean(), volume: z.number().int().min(0).max(100) }).nullable().optional(),
  /** Железо и показания; в остальных статусах их нет */
  hardware: hardwareSchema.optional(),
  sensors: sensorsSchema.optional(),
});

/** Подтверждение сообщения кассы с номером id */
const ackMsg = z.object({
  t: z.literal('ack'),
  id: z.number().int(),
  ok: z.boolean().default(true),
  error: z.string().max(200).optional(),
});

/**
 * Гость садится сам: логин и ПИН своего аккаунта. Касса отвечает result с тем же id; если вход принят,
 * следом приходит state с идущей сессией — времени ровно на столько, на сколько хватает баланса.
 */
const loginMsg = z.object({
  t: z.literal('login'),
  id: z.number().int(),
  login: z.string().trim().min(1).max(30),
  pin: z.string().min(1).max(20),
  /** Гость нажал «Согласен» на экране правил клуба */
  acceptRules: z.boolean().default(false),
});

/** Гость с аккаунтом закончил сам: сессия завершается, несыгранное возвращается на баланс */
const logoutMsg = z.object({
  t: z.literal('logout'),
  id: z.number().int(),
});

/**
 * Гость пополняет баланс сам, с экрана компьютера: логин, ПИН и сумма. Касса отвечает result со ссылкой
 * на оплату (payUrl) — программа ПК показывает её QR-кодом; гость платит в приложении банка (Click, Payme).
 * Деньги касса зачислит сама, когда сайт сообщит об оплате.
 */
const topupMsg = z.object({
  t: z.literal('topup'),
  id: z.number().int(),
  login: z.string().trim().min(1).max(30),
  pin: z.string().min(1).max(20),
  amount: z.number().int().min(1000).max(10_000_000),
});

/**
 * Снимок экрана — ответ на shot кассы с тем же id. data — картинка в base64 (JPEG до 1280 точек в ширину);
 * ok: false — компьютер не смог или снимки выключены (error — почему)
 */
const shotMsg = z.object({
  t: z.literal('shot'),
  id: z.number().int(),
  ok: z.boolean(),
  mime: z.enum(['image/jpeg', 'image/png', 'image/svg+xml']).optional(),
  data: z.string().max(SHOT_MAX).optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  error: z.string().max(200).optional(),
});

/**
 * Игры на компьютере: какие из списка кассы установлены (installed — их номера) и что компьютер нашёл сам
 * в Steam и Epic (found) — касса предлагает добавить найденное в список. Присылает после подключения и при смене списка
 */
const gamesMsg = z.object({
  t: z.literal('games'),
  installed: z.array(z.number().int()).max(1000),
  found: z
    .array(z.object({ kind: z.enum(['steam', 'epic', 'exe']), launch: z.string().max(260), name: z.string().max(120), args: z.string().max(260).default('') }))
    .max(500),
});

/** Гость запустил игру из окна «Игры». at — время по часам кассы (компьютер сверяет их); запуски без связи приходят позже */
const launchMsg = z.object({
  t: z.literal('launch'),
  gameId: z.number().int(),
  at: z.number().int().optional(),
});

/** Запуск только из списка: гость запустил то, чего в списке нет, — компьютер закрыл. Касса покажет и даст разрешить */
const blockedMsg = z.object({
  t: z.literal('blocked'),
  name: z.string().max(120),
  path: z.string().max(260),
});

/** Гость нажал «Позвать администратора» */
const callMsg = z.object({ t: z.literal('call') });

export const fromPcSchema = z.discriminatedUnion('t', [pairMsg, helloMsg, statusMsg, callMsg, ackMsg, loginMsg, logoutMsg, topupMsg, shotMsg, gamesMsg, launchMsg, blockedMsg]);
export type FromPc = z.infer<typeof fromPcSchema>;

/* ============================== Касса → компьютер ============================== */

export type ToPc =
  /** Ответ на pair: постоянный ключ. Программа ПК сохраняет его и дальше входит через hello */
  | { t: 'paired'; key: string; pcName: string }
  /** Ответ на hello: время сервера зала (по нему компьютер сверяет свои часы) и желаемое состояние */
  | { t: 'welcome'; protocol: number; serverTime: number; state: PcState; hallId?: string }
  /** Желаемое состояние. Компьютер применяет его и отвечает ack с тем же id */
  | { t: 'state'; id: number; serverTime: number; state: PcState }
  /** Сессия без лимита: наигранное изменилось. Ответа не ждём; старые программы ПК это сообщение не замечают */
  | { t: 'spent'; sessionId: string; minutes: number; sum: number }
  /** Сообщение администратора на экран */
  | { t: 'message'; id: number; text: string }
  /** Перезагрузить или выключить */
  | { t: 'power'; id: number; action: 'reboot' | 'shutdown' }
  /** Громкость 0–100 (один раз — дальше гость меняет сам). Компьютер отвечает ack */
  | { t: 'volume'; id: number; level: number }
  /** Снимок экрана: компьютер отвечает shot с тем же id */
  | { t: 'shot'; id: number }
  /** Ответ на login и logout: принято или нет; message — что показать гостю */
  | { t: 'result'; id: number; ok: boolean; code?: string; message?: string; payUrl?: string; amount?: number; expiresAt?: number | null }
  | { t: 'error'; code: string; message: string };

/** Коды закрытия соединения */
export const CLOSE = {
  /** Этот же компьютер подключился ещё раз — старое соединение закрывается */
  REPLACED: 4001,
  /** Ключ отозван или компьютер убрали из зала */
  REVOKED: 4003,
  /** Неверный код или ключ, непонятное сообщение */
  REJECTED: 4004,
} as const;
