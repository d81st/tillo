/** Раздел «settings»: что он отдаёт другим разделам. Страницы подключаются маршрутами напрямую (ленивая подгрузка). */
export { default as ModulesPicker } from './components/ModulesPicker';
export { botInvite, type TelegramInfo } from './settings.telegram';
export * as settingsApi from './settings.api';
export { type Announcement, type BusinessSettings, type Package } from './settings.types';
export { saveBusinessPart } from './settings.part';
