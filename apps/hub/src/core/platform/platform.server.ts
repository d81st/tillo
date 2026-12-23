import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { superadminOnly } from '../../middleware/auth.js';
import { isoDates } from '../lib/iso.js';
import { alertsEnabled, sendTestAlert } from '../alerts/index.js';
import { telegramEnabled } from '../telegram/index.js';
import { metricsSnapshot } from '../metrics/index.js';
import { demoFns } from '../demo/index.js';
import { platformBillingFns } from '../billing/billing.server.js';
import { businessIdSchema, createBusinessSchema, extraInputSchema, renameInputSchema, statusInputSchema } from './platform.schema.js';
import { createBusiness, extrasCatalog, listBusinesses, renameBusiness, resetOwnerPassword, securityOverview, setBusinessStatus, setExtra } from './platform.service.js';

const none = z.object({}).optional();
const sa = fn.meta({ guard: superadminOnly });
const read = sa.route({ method: 'GET' });

/**
 * Администратор системы (rpc.platform.*): регистрирует бизнесы, блокирует их и сбрасывает пароль владельца.
 * Видит только сведения о бизнесе (название, владелец, статус, число сотрудников) — ни клиентов, ни денег, ни отчётов.
 * Каждое его действие пишется в журнал бизнеса. Тарифы и оплаты подписки — ветка billing.
 */
export const platformFns = {
  /** Сообщения о сбоях: настроены ли (бот и группа) */
  alerts: read.input(none).handler(() => ({ enabled: alertsEnabled() && telegramEnabled(), bot: telegramEnabled(), group: alertsEnabled() })),
  /** Демо-бизнесы для переговоров с владельцами (глава 34) */
  demo: demoFns,
  /** Замеры сервера с последней выкатки: время функций, медленные запросы к базе, соединения, цикл событий, память */
  performance: read.input(none).handler(() => metricsSnapshot()),
  /** Пробное сообщение в группу сбоев */
  testAlert: sa.input(none).handler(() => sendTestAlert()),
  businesses: read.input(none).handler(async () => isoDates(await listBusinesses())),
  createBusiness: sa.input(createBusinessSchema).handler(({ input, context }) => createBusiness(input, context.user.id)),
  renameBusiness: sa.input(renameInputSchema).handler(({ input: { id, ...b }, context }) => renameBusiness(id, b, context.user.id)),
  block: sa.input(statusInputSchema).handler(({ input, context }) => setBusinessStatus(input.id, 'blocked', input.reason, context.user.id)),
  unblock: sa.input(statusInputSchema).handler(({ input, context }) => setBusinessStatus(input.id, 'active', input.reason, context.user.id)),
  resetOwnerPassword: sa.input(businessIdSchema).handler(({ input, context }) => resetOwnerPassword(input.id, context.user.id)),
  /** Услуги за доплату: какие бывают; подключить бизнесу или отключить */
  extras: read.input(none).handler(() => extrasCatalog()),
  setExtra: sa.input(extraInputSchema).handler(({ input, context }) => setExtra(input.id, input.extra, input.on, context.user.id)),
  security: read.input(none).handler(async () => isoDates(await securityOverview())),
  billing: platformBillingFns,
};
