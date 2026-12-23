export { salesFns } from './sales.server.js';
export { annulSale } from './sales.list.service.js';
/** Держатели чека: модули отраслей, в чей чек кладут товар (стол клуба, визит салона); подключение — src/modules.ts */
export { registerSaleHolder, registerSaleKeeper, registerSaleOrigin, type SaleHolder, type SaleOrigin } from './sales.holders.js';
