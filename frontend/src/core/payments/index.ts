/** Раздел «payments»: выбор оплаты (частями, в долг, по QR) — общий для сессий, визитов, заказов кафе; подключения провайдеров. */
export { buildFixedSettlement, buildSettlement, choiceError, debtPart, default as PaymentPicker, initialChoice, type PaymentChoice } from './components/PaymentPicker';
export { default as PayIntegrationsTab } from './components/PayIntegrationsTab';
export * as paymentsApi from './payments.api';
