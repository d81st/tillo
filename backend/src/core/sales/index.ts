export { salesRouter } from './sales.routes.js';
/** Держатели чека: модули отраслей, в чей чек кладут товар (стол клуба, визит салона); подключение — src/modules.ts */
export { registerSaleHolder, registerSaleKeeper, type SaleHolder, type SaleKeeper } from './sales.holders.js';
