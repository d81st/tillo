import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DIRECTIONS, PERM_MODULE, PERMISSIONS } from '../../catalog/directions.js';
import { ROLE_PRESETS } from './permissions.js';

/**
 * Права собираются из описаний ядра и модулей (схема «ядро + модули», 29.11). Пресеты ролей и привязка прав к модулям
 * зафиксированы такими, какими были до перехода: сотрудники на проде не должны заметить разницы. Меняете права
 * роли по умолчанию осознанно — поправьте и этот список.
 */

/**
 * Модули, которые были до перехода: их права зафиксированы ниже. Новая отрасль сюда не вписывается — проверки смотрят
 * только на «прошлое» (права ядра и этих модулей), права новых модулей проверяются их описанием (`<модуль>.manifest.ts`).
 */
const LEGACY_MODULES = new Set(['debts', 'telegram', 'cafe', 'salon', 'stations', 'pchall', 'bookings', 'bar', 'shop', 'delivery', 'hotel', 'school', 'shifts', 'expenses']);
const isLegacy = (perm: string) => {
  const m = (PERM_MODULE as Record<string, string | undefined>)[perm];
  return m === undefined || LEGACY_MODULES.has(m);
};

const PRESETS: Record<string, string[]> = {
  "superadmin": [],
  "owner": [
    "audit.view",
    "bar.manage",
    "debts.approve",
    "payroll.manage",
    "reports.view",
    "school.manage",
    "services.manage",
    "settings.manage",
    "shift.confirm",
    "staff.manage",
    "stations.manage",
    "tables.manage",
    "tournaments.manage"
  ],
  "admin": [
    "audit.view",
    "bar.manage",
    "bar.sell",
    "bookings.manage",
    "debts.manage",
    "delivery.manage",
    "discount.apply",
    "expenses.manage",
    "hotel.manage",
    "hotel.pay",
    "hotel.void",
    "kitchen.view",
    "orders.manage",
    "orders.pay",
    "reports.view",
    "sales.refund",
    "school.manage",
    "school.own",
    "school.pay",
    "school.refund",
    "services.manage",
    "session.close",
    "session.start",
    "session.void",
    "settings.manage",
    "shift.close",
    "shift.confirm",
    "shift.open",
    "shop.manage",
    "shop.pay",
    "staff.manage",
    "stations.manage",
    "tables.manage",
    "tournaments.manage",
    "visits.manage",
    "visits.own",
    "visits.pay",
    "visits.void"
  ],
  "operator": [
    "bar.sell",
    "bookings.manage",
    "delivery.manage",
    "hotel.manage",
    "hotel.pay",
    "orders.manage",
    "orders.pay",
    "school.manage",
    "school.pay",
    "session.close",
    "session.start",
    "shift.close",
    "shift.open",
    "shop.manage",
    "shop.pay",
    "tournaments.manage",
    "visits.manage",
    "visits.pay"
  ],
  "master": [
    "school.own",
    "visits.own"
  ],
  "waiter": [
    "orders.manage"
  ],
  "cook": [
    "kitchen.view"
  ]
};

const PERM_MODULE_BEFORE: Record<string, string> = {
  "bar.sell": "bar",
  "bookings.manage": "bookings",
  "debts.approve": "debts",
  "debts.manage": "debts",
  "delivery.manage": "delivery",
  "expenses.manage": "expenses",
  "hotel.manage": "hotel",
  "hotel.pay": "hotel",
  "hotel.void": "hotel",
  "kitchen.view": "cafe",
  "orders.manage": "cafe",
  "orders.pay": "cafe",
  "sales.refund": "bar",
  "school.manage": "school",
  "school.own": "school",
  "school.pay": "school",
  "school.refund": "school",
  "services.manage": "salon",
  "shop.manage": "shop",
  "shop.pay": "shop",
  "tables.manage": "cafe",
  "tournaments.manage": "stations",
  "visits.manage": "salon",
  "visits.own": "salon",
  "visits.pay": "salon",
  "visits.void": "salon"
};

test('пресеты ролей — как до перехода на модули', () => {
  for (const [role, perms] of Object.entries(PRESETS)) {
    assert.deepEqual([...ROLE_PRESETS[role as keyof typeof ROLE_PRESETS]].filter(isLegacy).sort(), perms, role);
  }
});

test('права модулей гаснут при выключенном модуле — как до перехода', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(PERM_MODULE).filter(([, m]) => LEGACY_MODULES.has(m)).sort()), PERM_MODULE_BEFORE);
});

test('каждое право объявлено один раз, ключи модулей не повторяются', () => {
  assert.equal(new Set(PERMISSIONS).size, PERMISSIONS.length);
  assert.equal(new Set(DIRECTIONS.map((d) => d.key)).size, DIRECTIONS.length);
  for (const d of DIRECTIONS) for (const r of d.requires) assert.ok(DIRECTIONS.some((x) => x.key === r), `${d.key} требует ${r}`);
});
