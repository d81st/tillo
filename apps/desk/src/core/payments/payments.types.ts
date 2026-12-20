import type { rpc } from '@/shared/rpc';

/** Типы оплат и чеков — с сервера (`apps/hub/src/core/payments/payments.types.ts`), через функции `rpc.payments.*` */
type Out<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>;

/** Включена ли оплата по QR */
export type OnlineConfig = Out<typeof rpc.payments.online.config>;
export type OnlinePayment = Out<typeof rpc.payments.online.get>;
type IntegrationsView = Out<typeof rpc.payments.integrations.list>;
export type IntegrationView = NonNullable<IntegrationsView['online']>;
export type ProviderInfo = IntegrationsView['providers']['online'][number];
export type FiscalReceipt = Out<typeof rpc.payments.fiscal.receipts>[number];
