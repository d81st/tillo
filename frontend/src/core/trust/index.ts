/** Баллы доверия: условие «в долг — только после порога». Карточка клиента и настройки бизнеса. */
export { default as CustomerTrust } from './components/CustomerTrust';
export { default as TrustSettingsCard } from './components/TrustSettingsCard';
export * as trustApi from './trust.api';
export type { CustomerTrust as CustomerTrustData, TrustSettings } from './trust.types';
