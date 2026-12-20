import type { rpc } from '@/shared/rpc';

type ListItem = Awaited<ReturnType<typeof rpc.products.list>>[number];

/**
 * Товар — тип с сервера (`ProductView` в apps/hub/src/core/products/products.model.ts и список `rpc.products.list`).
 * Быстрые товары кассы (`rpc.products.top`) приходят без вариантов, техкарты и цены группы — эти поля необязательные.
 */
export type Product = Omit<ListItem, 'options' | 'recipe' | 'groupPrice'> & Partial<Pick<ListItem, 'options' | 'recipe' | 'groupPrice'>>;

/** Вариант или добавка блюда (кафе) */
export type ProductOption = ListItem['options'][number];

/** Чек кассы в списке продаж — тип с сервера (`rpc.sales.list`) */
export type SaleRow = Awaited<ReturnType<typeof rpc.sales.list>>[number];

/** Чек для возврата */
export interface ReturnInfo {
  id: number;
  createdAt: string;
  total: number;
  paymentMethod: string | null;
  /** Почему возврат нельзя оформить (null — можно) */
  blocker: string | null;
  items: Array<{ id: number; productId: number; name: string; qty: number; qtyUnit: number; amount: number; returnedQty: number; refunded: number }>;
  returns: Array<{ id: number; createdAt: string; total: number; method: 'cash' | 'card'; reason: string; by: string | null }>;
}

