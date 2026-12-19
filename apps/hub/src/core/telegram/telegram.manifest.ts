import { defineModule } from '../../catalog/manifest.js';

/** Telegram-бот для клиентов */
export const TELEGRAM_MODULE = defineModule({
  key: 'telegram',
  kind: 'tool',
  label: 'Telegram-бот для клиентов',
  description: 'Клиент видит свой долг и историю, получает напоминания',
  icon: 'send',
  requires: ['debts'],
  permissions: [],
});
