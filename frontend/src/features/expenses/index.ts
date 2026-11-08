/** Раздел «expenses»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as ExpenseSheet } from './components/ExpenseSheet';
export * as expensesApi from './expenses.api';
export { type Expense } from './expenses.types';
