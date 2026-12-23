import type { AnyRouter } from '@tillo/rpc/server';
import { SERVER_FNS } from './server-fns.js';

/**
 * Что открыто по ключу API (`/api/v1/<ветка>/<функция>`, учебник, глава 60) — только перечисленное здесь: работа бизнеса.
 * Сюда не входит управление: вход и сотрудники, подписка и платформа, ключи и подключения, фирменный стиль, журнал аудита.
 * Добавить ветку — осознанно: чужие сайты начнут на неё опираться, и ответы менять станет нельзя.
 */
// Всё, кроме подключения касс (apps): оно выдаёт коды доступа к залу
const { apps, ...pchall } = SERVER_FNS.pchall;
void apps;

export const API_FNS = {
  customers: SERVER_FNS.customers,
  debts: SERVER_FNS.debts,
  loyalty: SERVER_FNS.loyalty,
  trust: SERVER_FNS.trust,
  products: SERVER_FNS.products,
  sales: SERVER_FNS.sales,
  suppliers: SERVER_FNS.suppliers,
  payments: { online: SERVER_FNS.payments.online },
  reports: SERVER_FNS.reports,
  search: SERVER_FNS.search,
  settings: {
    /** Настройки бизнеса: название, часы, правила долга и броней */
    business: SERVER_FNS.settings.business,
    ratePlans: SERVER_FNS.settings.ratePlans,
    packages: SERVER_FNS.settings.packages,
  },
  shifts: SERVER_FNS.shifts,
  expenses: SERVER_FNS.expenses,
  payroll: SERVER_FNS.payroll,
  pult: SERVER_FNS.pult,
  cafe: SERVER_FNS.cafe,
  club: SERVER_FNS.club,
  delivery: SERVER_FNS.delivery,
  expertise: SERVER_FNS.expertise,
  hotel: SERVER_FNS.hotel,
  pchall,
  salon: SERVER_FNS.salon,
  school: SERVER_FNS.school,
  shop: SERVER_FNS.shop,
} satisfies AnyRouter;
