import type { rpc } from '@/shared/rpc';
import type { TrustStatus } from '../../shared/types';

/** Кредитная история клиента — тип с сервера (`rpc.customers.card`) */
export type CreditHistory = CustomerDetail['credit'];

export interface CustomerRef {
  id: number;
  name: string;
  phone: string;
  trustStatus: TrustStatus;
}

/** Клиент в списке — тип с сервера (`apps/hub/src/core/customers/customers.types.ts`, даты — строками) */
export type Customer = Awaited<ReturnType<typeof rpc.customers.list>>[number];

/** Карточка клиента: данные, лимит, кредитная история, поручитель и последние визиты */
export type CustomerDetail = Awaited<ReturnType<typeof rpc.customers.card>>;
