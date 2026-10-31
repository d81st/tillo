/**
 * Название продукта — в одном месте. Tillo: англ. till — касса, узб. tillo — золото.
 * Вместе с этими строками меняются index.html (заголовок до загрузки) и public/manifest.webmanifest.
 * Ключи хранилища прежнего названия переносятся при запуске (shared/storageMigrate.ts).
 */
export const BRAND = {
  name: import.meta.env.VITE_BRAND_NAME ?? 'Tillo',
  tagline: import.meta.env.VITE_BRAND_TAGLINE ?? 'учёт и касса для бизнеса',
};
