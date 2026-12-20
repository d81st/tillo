import { rpc } from '@/shared/rpc';
import { liveData } from '@/solid/shared/hooks';

/** Запросы «Бара» — одно описание для страницы и маршрута, который грузит их заранее (core.screen.ts, `prefetch`) */
export const productsList = liveData({ queryKey: ['products.list'], fetch: () => rpc.products.list(), topics: ['products'], pollMs: 30000 });
/** Продажи за сегодня (без права на отчёты) или последние */
export const salesList = liveData({ queryKey: ['sales.list'], fetch: () => rpc.sales.list({}), topics: ['sales'], pollMs: 30000 });
