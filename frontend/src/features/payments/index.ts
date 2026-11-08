/** Раздел «payments»: выбор оплаты (частями, в долг) — общий для сессий, визитов, заказов кафе. */
export { buildFixedSettlement, buildSettlement, choiceError, debtPart, default as PaymentPicker, initialChoice, type PaymentChoice } from './components/PaymentPicker';
