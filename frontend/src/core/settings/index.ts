/** Раздел «settings»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as AccountTab } from './components/AccountTab';
export { default as ModulesPicker } from './components/ModulesPicker';
export { botInvite, useTelegramInfo } from './components/TelegramBot';
export * as settingsApi from './settings.api';
export { type Announcement, type BusinessSettings, type Package } from './settings.types';
export { saveBusinessPart } from './settings.part';
