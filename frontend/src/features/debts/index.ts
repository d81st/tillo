/** Раздел «debts»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { CreditStats, LimitBar, TrustBadge, TrustScale, trustVars } from './components/Credit';
export { HistorySheet, NewDebtSheet, PaySheet } from './components/DebtSheets';
export * as debtsApi from './debts.api';
export { type DebtHistory } from './debts.types';
