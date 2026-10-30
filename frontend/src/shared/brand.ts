/**
 * Название продукта — в одном месте. Платформа вырастает из «Game Club» в сервис для разных видов бизнеса:
 * при ребрендинге меняются эти строки, index.html (заголовок до загрузки) и public/manifest.webmanifest.
 * Ключи хранилища браузера (вход, корзина) не переименовываем — иначе всех разлогинит и корзины пропадут.
 */
export const BRAND = {
  name: import.meta.env.VITE_BRAND_NAME ?? 'Game Club',
  tagline: import.meta.env.VITE_BRAND_TAGLINE ?? 'пульт клуба',
};
