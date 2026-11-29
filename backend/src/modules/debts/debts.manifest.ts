import { defineModule } from '../../catalog/manifest.js';

/** Долги: запись в долг, лимиты, кредитная история, утверждение погашений */
export const DEBTS_MODULE = defineModule({
  key: 'debts',
  kind: 'tool',
  label: 'Долги',
  description: 'Запись в долг, лимиты и уровни доверия, кредитная история, «Позвонить», утверждение погашений',
  icon: 'debt',
  requires: [],
  permissions: [
    { key: 'debts.manage', roles: ['admin'] },
    // Утверждать погашения — по умолчанию только владелец
    { key: 'debts.approve', roles: ['owner'] },
  ],
});
