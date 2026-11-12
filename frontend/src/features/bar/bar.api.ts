import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: barApi.fn<Тип>(…) */

/** GET /api/products */
export const listProducts = <T = unknown>() => api<T>('/api/products');

/** GET /api/sales */
export const listSales = <T = unknown>() => api<T>('/api/sales');

/** DELETE /api/products/{productId} */
export const removeProduct = <T = unknown>(productId: string | number) => api<T>(`/api/products/${productId}`, { method: 'DELETE' });

/** DELETE /api/sales/{saleId} */
export const removeSale = <T = unknown>(saleId: string | number, body?: unknown) => api<T>(`/api/sales/${saleId}`, { method: 'DELETE', body });

/** GET /api/products/top?limit=8 */
export const topProducts = <T = unknown>() => api<T>('/api/products/top?limit=8');

/** GET /api/suppliers */
export const listSuppliers = <T = unknown>() => api<T>('/api/suppliers');

/** POST /api/products/receipts */
export const createReceipt = <T = unknown>(body: unknown) => api<T>('/api/products/receipts', { method: 'POST', body });
/** GET /api/products/batches?days= */
export const listBatches = <T = unknown>(days = 30) => api<T>(`/api/products/batches?days=${days}`);
/** GET /api/products/supplier-orders */
export const listSupplierOrders = <T = unknown>() => api<T>('/api/products/supplier-orders');
/** POST /api/products/supplier-orders */
export const createSupplierOrder = <T = unknown>(body: unknown) => api<T>('/api/products/supplier-orders', { method: 'POST', body });
/** POST /api/products/supplier-orders/:id/receive */
export const receiveSupplierOrder = <T = unknown>(id: number, body: unknown) => api<T>(`/api/products/supplier-orders/${id}/receive`, { method: 'POST', body });
/** POST /api/products/supplier-orders/:id/cancel */
export const cancelSupplierOrder = <T = unknown>(id: number) => api<T>(`/api/products/supplier-orders/${id}/cancel`, { method: 'POST', body: {} });

/** GET /api/products/receipts */
export const listReceipts = <T = unknown>() => api<T>('/api/products/receipts');

/** GET /api/products/{productId}/moves */
export const listProductMoves = <T = unknown>(productId: string | number) => api<T>(`/api/products/${productId}/moves`);

/** POST /api/products/{productId}/stock */
export const moveStock = <T = unknown>(productId: string | number, body: unknown) => api<T>(`/api/products/${productId}/stock`, { method: 'POST', body });

/** GET /api/suppliers/{supplierId} */
export const getSupplier = <T = unknown>(supplierId: string | number) => api<T>(`/api/suppliers/${supplierId}`);

/** POST /api/suppliers/{supplierId}/payments */
export const paySupplier = <T = unknown>(supplierId: string | number, body: unknown) => api<T>(`/api/suppliers/${supplierId}/payments`, { method: 'POST', body });

/** POST /api/sales */
export const createSale = <T = unknown>(body: unknown) => api<T>('/api/sales', { method: 'POST', body });

/** GET /api/sales/returnable?q={q} */
export const listReturnable = <T = unknown>(q: unknown) => api<T>(`/api/sales/returnable?q=${q}`);

/** GET /api/sales/{saleId}/return-info */
export const getReturnInfo = <T = unknown>(saleId: string | number) => api<T>(`/api/sales/${saleId}/return-info`);

/** POST /api/sales/{saleId}/returns */
export const createReturn = <T = unknown>(saleId: string | number, body: unknown) => api<T>(`/api/sales/${saleId}/returns`, { method: 'POST', body });

/** PUT /api/products/{productId}/options */
export const setProductOptions = <T = unknown>(productId: string | number, body: unknown) => api<T>(`/api/products/${productId}/options`, { method: 'PUT', body });

/** Изменить товар (PUT /api/products/{id}) или создать (POST /api/products), если id нет */
export const saveProduct = <T = unknown>(id: number | null | undefined, body: unknown) =>
  id ? api<T>(`/api/products/${id}`, { method: 'PUT', body }) : api<T>('/api/products', { method: 'POST', body });

/** Изменить поставщика (PUT /api/suppliers/{id}) или создать (POST /api/suppliers), если id нет */
export const saveSupplier = <T = unknown>(id: number | null | undefined, body: unknown) =>
  id ? api<T>(`/api/suppliers/${id}`, { method: 'PUT', body }) : api<T>('/api/suppliers', { method: 'POST', body });

/** PUT /api/products/:id/recipe — состав блюда целиком; пустой список убирает техкарту */
export const saveRecipe = <T = unknown>(productId: string | number, body: unknown) => api<T>(`/api/products/${productId}/recipe`, { method: 'PUT', body });

/** GET /api/products/counts — ревизии: открытые сверху */
export const listCounts = <T = unknown>() => api<T>('/api/products/counts');

/** POST /api/products/counts — начать ревизию бара или склада (можно по одной категории) */
export const startCount = <T = unknown>(body: unknown) => api<T>('/api/products/counts', { method: 'POST', body });

/** GET /api/products/counts/:id — ревизия с товарами */
export const getCount = <T = unknown>(countId: string | number) => api<T>(`/api/products/counts/${countId}`);

/** PUT /api/products/counts/:id/items/:productId — сколько насчитали; null снимает отметку */
export const setCountItem = <T = unknown>(countId: string | number, productId: string | number, body: unknown) =>
  api<T>(`/api/products/counts/${countId}/items/${productId}`, { method: 'PUT', body });

/** POST /api/products/counts/:id/finish — провести: расхождения уходят в остатки */
export const finishCount = <T = unknown>(countId: string | number) => api<T>(`/api/products/counts/${countId}/finish`, { method: 'POST', body: {} });

/** POST /api/products/counts/:id/cancel — отменить ревизию без изменений остатков */
export const cancelCount = <T = unknown>(countId: string | number) => api<T>(`/api/products/counts/${countId}/cancel`, { method: 'POST', body: {} });

