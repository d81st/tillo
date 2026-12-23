import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { requestOrigin } from '../../http/request.js';
import { config } from '../../config.js';
import { MONEY_PERMS } from '../../middleware/auth.js';
import { isoDates } from '../lib/iso.js';
import { createOnlineSchema, fiscalListSchema, integrationKindSchema, integrationSaveSchema, onlineListSchema, onlineRefundedSchema } from './payments.schema.js';
import { getIntegrations, removeIntegration, saveIntegration } from './payments.integrations.service.js';
import { cancelOnlinePayment, markOnlineRefunded, createOnlinePayment, getOnlinePayment, listOnlinePayments, onlineConfig } from './payments.online.service.js';
import { fiscalSummary, listReceipts, retryReceipt } from './payments.fiscal.service.js';

/** Внешний адрес сервера: для ссылки оплаты и адреса уведомлений провайдера */
const origin = (request: FastifyRequest) => config.publicUrl.replace(/\/$/, '') || requestOrigin(request);
const id = z.object({ id: z.number().int().positive() });
const kind = z.object({ kind: integrationKindSchema });
const read = fn.route({ method: 'GET' });

/**
 * Оплаты и чеки (rpc.payments.*): подключения провайдеров, онлайн-оплата по QR, очередь фискальных чеков.
 * Уведомления провайдеров и тестовая страница «банка» — адреса `payments.routes.ts`: их зовут чужие серверы и гость.
 */
export const paymentsFns = {
  /** Ключи мерчанта и кассы — только владелец и администратор */
  integrations: {
    list: read
      .meta({ perms: ['settings.manage'] })
      .handler(async ({ context }) => isoDates(await getIntegrations(origin(context.request)))),
    save: fn
      .meta({ perms: ['settings.manage'], live: ['integrations'] })
      .input(integrationSaveSchema.extend(kind.shape))
      .handler(async ({ input: { kind: k, ...d }, context }) => isoDates(await saveIntegration(k, d, context.user, origin(context.request)))),
    remove: fn
      .meta({ perms: ['settings.manage'], live: ['integrations'] })
      .input(kind)
      .handler(({ input, context }) => removeIntegration(input.kind, context.user)),
  },
  /** Онлайн-оплата по QR: выставить и смотреть — тем, кто принимает деньги (официант, мастер, повар без права оплаты — нет) */
  online: {
    /** Какие онлайн-оплаты подключены */
    config: read.handler(() => onlineConfig()),
    /** Онлайн-оплаты */
    list: read
      .meta({ perms: [...MONEY_PERMS] })
      .input(onlineListSchema)
      .handler(async ({ input }) => isoDates(await listOnlinePayments(input.state))),
    /** Счёт на онлайн-оплату: вернётся ссылка для клиента */
    create: fn
      .meta({ perms: [...MONEY_PERMS], live: ['online-payments'] })
      .input(createOnlineSchema)
      .handler(async ({ input, context }) => isoDates(await createOnlinePayment(input, context.user, origin(context.request)))),
    /** Онлайн-оплата: оплачена или ещё ждёт */
    get: read
      .meta({ perms: [...MONEY_PERMS] })
      .input(id)
      .handler(async ({ input }) => isoDates(await getOnlinePayment(input.id))),
    /** Отменить неоплаченный счёт */
    cancel: fn
      .meta({ perms: [...MONEY_PERMS], live: ['online-payments'] })
      .input(id)
      .handler(async ({ input, context }) => isoDates(await cancelOnlinePayment(input.id, context.user))),
    /** Отметить: деньги по не проведённой оплате вернули гостю */
    refunded: fn
      .meta({ perms: ['settings.manage', 'sales.refund'], live: ['online-payments'] })
      .input(onlineRefundedSchema)
      .handler(async ({ input, context }) => isoDates(await markOnlineRefunded(input.id, input.note, context.user))),
  },
  /** Фискальные чеки: очередь видят владелец, администратор и тот, кто смотрит отчёты; повтор — тот, кто ведёт настройки */
  fiscal: {
    receipts: read
      .meta({ perms: ['settings.manage', 'reports.view'] })
      .input(fiscalListSchema)
      .handler(async ({ input }) => isoDates(await listReceipts(input.status))),
    summary: read.meta({ perms: ['settings.manage', 'reports.view'] }).handler(() => fiscalSummary()),
    retry: fn
      .meta({ perms: ['settings.manage'], live: ['fiscal'] })
      .input(id)
      .handler(async ({ input }) => isoDates(await retryReceipt(input.id))),
  },
};
