export { suppliersRouter } from './suppliers.routes.js';
/** Приход товара (модуль products) заводит поставщика и платит ему сразу */
export { findOrCreateSupplier, paySupplier, supplierDebt } from './suppliers.service.js';
