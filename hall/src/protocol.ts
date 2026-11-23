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
   * выключают клубы, у которых игры на аккаунтах клуба
   */
  cleanup: z.object({ accounts: z.boolean() }).default({ accounts: true }),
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

/** Раз в несколько секунд: что на компьютере на самом деле */
const statusMsg = z.object({
  t: z.literal('status'),
  locked: z.boolean(),
  /** Сессия, которую компьютер сейчас показывает */
  sessionId: z.string().nullable().default(null),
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

export const fromPcSchema = z.discriminatedUnion('t', [pairMsg, helloMsg, statusMsg, ackMsg, loginMsg, logoutMsg, topupMsg]);
export type FromPc = z.infer<typeof fromPcSchema>;

/* ============================== Касса → компьютер ============================== */

export type ToPc =
  /** Ответ на pair: постоянный ключ. Программа ПК сохраняет его и дальше входит через hello */
  | { t: 'paired'; key: string; pcName: string }
  /** Ответ на hello: время сервера зала (по нему компьютер сверяет свои часы) и желаемое состояние */
  | { t: 'welcome'; protocol: number; serverTime: number; state: PcState; hallId?: string }
  /** Желаемое состояние. Компьютер применяет его и отвечает ack с тем же id */
  | { t: 'state'; id: number; serverTime: number; state: PcState }
  /** Сообщение администратора на экран */
  | { t: 'message'; id: number; text: string }
  /** Перезагрузить или выключить */
  | { t: 'power'; id: number; action: 'reboot' | 'shutdown' }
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
