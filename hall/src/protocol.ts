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
    })
    .nullable(),
});
export type PcState = z.infer<typeof pcStateSchema>;

/* ============================== Компьютер → касса ============================== */

/** Первое подключение: код из кассы меняется на постоянный ключ */
const pairMsg = z.object({
  t: z.literal('pair'),
  code: z.string().regex(/^\d{6}$/),
  machine: z.string().max(100).default(''),
  version: z.string().max(40).default(''),
});

/** Каждое следующее подключение: компьютер называет свой ключ */
const helloMsg = z.object({
  t: z.literal('hello'),
  key: z.string().min(20).max(100),
  machine: z.string().max(100).default(''),
  version: z.string().max(40).default(''),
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

export const fromPcSchema = z.discriminatedUnion('t', [pairMsg, helloMsg, statusMsg, ackMsg]);
export type FromPc = z.infer<typeof fromPcSchema>;

/* ============================== Касса → компьютер ============================== */

export type ToPc =
  /** Ответ на pair: постоянный ключ. Программа ПК сохраняет его и дальше входит через hello */
  | { t: 'paired'; key: string; pcName: string }
  /** Ответ на hello: время сервера зала (по нему компьютер сверяет свои часы) и желаемое состояние */
  | { t: 'welcome'; protocol: number; serverTime: number; state: PcState }
  /** Желаемое состояние. Компьютер применяет его и отвечает ack с тем же id */
  | { t: 'state'; id: number; serverTime: number; state: PcState }
  /** Сообщение администратора на экран */
  | { t: 'message'; id: number; text: string }
  /** Перезагрузить или выключить */
  | { t: 'power'; id: number; action: 'reboot' | 'shutdown' }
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
