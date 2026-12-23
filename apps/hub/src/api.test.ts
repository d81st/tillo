/**
 * Интеграционные тесты API на живой PostgreSQL.
 * Нужна отдельная (одноразовая!) база: TEST_DATABASE_URL=postgresql://... npm test
 * Без TEST_DATABASE_URL тесты пропускаются.
 *
 * Тесты лежат по модулям в src/api-tests/ (общая подготовка — kit.ts) и идут одним прогоном по номеру места
 * (`test(место, название, …)`): многие опираются на состояние, оставленное раньше (открытая смена, остатки,
 * мастера салона для зарплаты, данные для проверок безопасности в самом конце).
 */
import { describe } from 'node:test';
import { runTests, setupApi, TEST_DB } from './api-tests/kit.js';
import kassaTests from './api-tests/kassa.js';
import rpcTests from './api-tests/rpc.js';
import debtsTests from './api-tests/debts.js';
import expensesPayrollTests from './api-tests/expenses-payroll.js';
import reportsTests from './api-tests/reports.js';
import staffAuthTests from './api-tests/staff-auth.js';
import expertiseTests from './api-tests/expertise.js';
import platformTests from './api-tests/platform.js';
import clubTests from './api-tests/club.js';
import telegramTests from './api-tests/telegram.js';
import salonTests from './api-tests/salon.js';
import shopTests from './api-tests/shop.js';
import cafeTests from './api-tests/cafe.js';
import loyaltyGroupsTests from './api-tests/loyalty-groups.js';
import hotelTests from './api-tests/hotel.js';
import paymentsTests from './api-tests/payments.js';
import pchallTests from './api-tests/pchall.js';
import schoolTests from './api-tests/school.js';
import apiKeyTests from './api-tests/api-keys.js';
import brandTests from './api-tests/brand.js';
import moneyTests from './api-tests/money.js';
import startTests from './api-tests/start.js';
import ownerWorksTests from './api-tests/ownerworks.js';
import securityTests from './api-tests/security.js';

describe('API', { skip: !TEST_DB && 'TEST_DATABASE_URL не задан' }, () => {
  setupApi();
  kassaTests();
  rpcTests();
  debtsTests();
  expensesPayrollTests();
  reportsTests();
  staffAuthTests();
  expertiseTests();
  platformTests();
  clubTests();
  telegramTests();
  salonTests();
  shopTests();
  cafeTests();
  loyaltyGroupsTests();
  hotelTests();
  paymentsTests();
  pchallTests();
  schoolTests();
  brandTests();
  apiKeyTests();
  moneyTests();
  startTests();
  ownerWorksTests();
  securityTests();
  runTests();
});
