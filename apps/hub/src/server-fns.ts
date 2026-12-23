/**
 * Дерево серверных функций Tillo (учебник, глава 6): ветка — модуль (`modules/<модуль>/<модуль>.server.ts`) или часть
 * ядра (`core/<часть>/<часть>.server.ts`), лист — функция. Адрес — POST /api/rpc/<модуль>/<функция>; экран вызывает `rpc.<модуль>.<функция>(...)` и берёт отсюда
 * только тип (`import type { ServerFns }`) — серверный код в браузер не попадает.
 */
import { accountFns } from './core/account/index.js';
import { authFns } from './core/auth/index.js';
import { apiKeysFns } from './core/api/index.js';
import { billingFns } from './core/billing/index.js';
import { brandFns } from './core/brand/index.js';
import { platformFns } from './core/platform/index.js';
import { signupFns } from './core/signup/index.js';
import { customersFns } from './core/customers/index.js';
import { debtsFns } from './core/debts/index.js';
import { devicesFns } from './core/devices/index.js';
import { documentsFns } from './core/documents/index.js';
import { filesFns } from './core/files/index.js';
import { settingsFns } from './core/settings/index.js';
import { telegramFns } from './core/telegram/index.js';
import { usersFns } from './core/users/index.js';
import { groupsFns } from './core/groups/index.js';
import { loyaltyFns } from './core/loyalty/index.js';
import { numberingFns } from './core/numbering/index.js';
import { startFns } from './core/start/index.js';
import { paymentsFns } from './core/payments/index.js';
import { productsFns } from './core/products/index.js';
import { reportsFns } from './core/reports/index.js';
import { salesFns } from './core/sales/index.js';
import { searchFns } from './core/search/index.js';
import { suppliersFns } from './core/suppliers/index.js';
import { trustFns } from './core/trust/index.js';
import { auditFns } from '@modules/audit/audit.server.js';
import { cafeFns } from '@modules/cafe/cafe.server.js';
import { bookingsFns } from '@modules/club/bookings/bookings.server.js';
import { membershipsFns } from '@modules/club/memberships/memberships.server.js';
import { planFns } from '@modules/club/plan/plan.server.js';
import { sessionsFns } from '@modules/club/sessions/sessions.server.js';
import { stationsFns } from '@modules/club/stations/stations.server.js';
import { tournamentsFns } from '@modules/club/tournaments/tournaments.server.js';
import { deliveryFns } from '@modules/delivery/delivery.server.js';
import { expertiseFns } from '@modules/expertise/expertise.server.js';
import { expensesFns } from '@modules/expenses/expenses.server.js';
import { hotelFns } from '@modules/hotel/hotel.server.js';
import { payrollFns } from '@modules/payroll/payroll.server.js';
import { pchallFns } from '@modules/pchall/pchall.server.js';
import { pultFns } from '@modules/pult/pult.server.js';
import { salonFns } from '@modules/salon/salon.server.js';
import { schoolFns } from '@modules/school/school.server.js';
import { shiftsFns } from '@modules/shifts/shifts.server.js';
import { shopFns } from '@modules/shop/shop.server.js';

export const SERVER_FNS = {
  /** Ядро: вход, регистрация, аккаунт, подписка, панель администратора системы и другие части ядра */
  account: accountFns,
  api: apiKeysFns,
  auth: authFns,
  billing: billingFns,
  brand: brandFns,
  platform: platformFns,
  signup: signupFns,
  customers: customersFns,
  debts: debtsFns,
  devices: devicesFns,
  documents: documentsFns,
  files: filesFns,
  groups: groupsFns,
  loyalty: loyaltyFns,
  numbering: numberingFns,
  payments: paymentsFns,
  products: productsFns,
  reports: reportsFns,
  sales: salesFns,
  search: searchFns,
  settings: settingsFns,
  start: startFns,
  suppliers: suppliersFns,
  telegram: telegramFns,
  trust: trustFns,
  users: usersFns,
  audit: auditFns,
  /** Кафе: части — ветки (rpc.cafe.orders.pay()) */
  cafe: cafeFns,
  /** Отрасль клуба: части — ветки (rpc.club.plan.get()) */
  club: {
    bookings: bookingsFns,
    memberships: membershipsFns,
    plan: planFns,
    sessions: sessionsFns,
    stations: stationsFns,
    tournaments: tournamentsFns,
  },
  delivery: deliveryFns,
  expenses: expensesFns,
  expertise: expertiseFns,
  hotel: hotelFns,
  payroll: payrollFns,
  pchall: pchallFns,
  pult: pultFns,
  salon: salonFns,
  school: schoolFns,
  shifts: shiftsFns,
  shop: shopFns,
};

export type ServerFns = typeof SERVER_FNS;
