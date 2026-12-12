/** Telegram-бот для клиентов: что знает о нём экран и текст приглашения — общие для React и Solid */

export interface TelegramInfo {
  enabled: boolean;
  /** Бот подключён на сервере (токен есть), даже если у клуба модуль выключен */
  configured: boolean;
  username: string | null;
  link: string | null;
}

/** Текст для клиента: где смотреть свой долг */
export function botInvite(link: string): string {
  return `Свой долг, историю оплат и напоминания можно смотреть в Telegram: ${link} — нажмите «Старт» и поделитесь номером телефона.`;
}
