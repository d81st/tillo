/** Раздел «billing»: подписка бизнеса на Tillo — баннер, тарифы и оплаты у администратора системы (вкладка настроек — components/SubscriptionTab.solid.tsx). */
export { default as SubscriptionBanner } from './components/SubscriptionBanner';
export { default as PlatformBillingTab } from './components/PlatformBillingTab';
export { AccessSheet, PaymentSheet, type BillingBusiness } from './components/BusinessBillingSheets';
export { STATE_LABELS, STATE_TONES, subscriptionLine } from './billing.text';
export * as billingApi from './billing.api';
