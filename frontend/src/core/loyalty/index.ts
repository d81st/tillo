/** Раздел «loyalty»: баллы клиента — блок в окнах оплаты, карточка клиента, настройки. */
export { default as LoyaltyBlock } from './components/LoyaltyBlock';
export { loyaltyBody, pointsFor } from './loyalty.model';
export * as loyaltyApi from './loyalty.api';
export type { CustomerLoyalty, LoyaltyChoice, LoyaltyStatus } from './loyalty.types';
export { default as LoyaltySettingsCard } from './components/LoyaltySettingsCard';
export { default as CustomerPoints } from './components/CustomerPoints';
