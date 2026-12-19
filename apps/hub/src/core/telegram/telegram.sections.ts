import { asSystem, query } from '../../db/pool.js';
import type { TelegramLink } from './telegram.bot.js';

/**
 * Раздел бота, который приносит модуль отрасли (ядро + модули, шаг 3): запись в салон, проживание, заказ
 * из каталога, учёба детей. Ядро бота — номер клиента, долги, история, уведомления, итоги владельцу — разделов
 * не знает: показывает кнопки разделов, передаёт им нажатия, ссылки и текст. Подключение — src/modules.ts.
 */
export interface BotSection {
  /** Модуль-владелец */
  module: string;
  /** Кнопки раздела в меню клиента (одна строка) — если у клиента в разделе что-то есть; иначе null */
  menu?(link: TelegramLink): Promise<string[] | null>;
  /** Кнопки меню и команды раздела */
  commands?: Array<{ button?: string; cmd?: string; run(chatId: number, link: TelegramLink): Promise<void> }>;
  /** Ссылка из бизнеса: t.me/бот?start=<prefix><номер бизнеса> */
  deepLink?: DeepLink;
  /** Нажатие кнопки под сообщением: подсказка (пустая строка — без подсказки) или null, если кнопка не этого раздела */
  callback?(chatId: number, messageId: number | undefined, data: string, link: TelegramLink): Promise<string | null>;
  /** Свободный текст (адрес доставки, которого ждал раздел): true — обработан */
  text?(chatId: number, text: string): Promise<boolean>;
  /** Строки «Что умеет бот» */
  help?: string[];
}

export interface DeepLink {
  /** Одна строчная буква: s — салон, m — магазин */
  prefix: string;
  /** Бизнес по ссылке, если он сейчас принимает клиентов через бота */
  find(id: number): Promise<{ id: number; name: string } | null>;
  /** Приветствие тому, кто ещё не поделился номером */
  welcome(name: string): string[];
  /** Строка «Запись в «…».» после «Здравствуйте» */
  hello(name: string): string;
  /** Бизнес по ссылке сейчас не принимает клиентов через бота */
  unavailable: string;
  /** Запомнить, что клиент пришёл в этот бизнес (кнопки раздела появятся в меню) */
  remember(chatId: number, id: number): Promise<void>;
  /** Открыть раздел для этого бизнеса */
  start(chatId: number, link: TelegramLink, id: number): Promise<void>;
}

const sections: BotSection[] = [];

/** Подключить раздел бота (вызывает src/modules.ts при старте) */
export function registerBotSection(section: BotSection): void {
  if (sections.some((s) => s.module === section.module)) return;
  const prefix = section.deepLink?.prefix;
  if (prefix && (!/^[a-z]$/.test(prefix) || prefix === 'u' || sections.some((s) => s.deepLink?.prefix === prefix))) {
    throw new Error(`Раздел бота «${section.module}»: ссылка «${prefix}» занята или неверна`);
  }
  sections.push(section);
}

export function botSections(): readonly BotSection[] {
  return sections;
}

/** Клиент пришёл по ссылке бизнеса этого модуля — помним, чтобы показывать кнопки раздела */
export async function rememberPlace(chatId: number | string, module: string, businessId: number): Promise<void> {
  await asSystem(async () => {
    await query(
      `INSERT INTO telegram_link_places (chat_id, module, business_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [chatId, module, businessId],
    );
  });
}

/** Бизнесы модуля, куда клиент пришёл по ссылке */
export async function placesOf(chatId: number | string, module: string): Promise<number[]> {
  return asSystem(async () =>
    (await query<{ business_id: number }>('SELECT business_id FROM telegram_link_places WHERE chat_id = $1 AND module = $2', [chatId, module])).rows.map(
      (r) => r.business_id,
    ),
  );
}
