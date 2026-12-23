/** Цвета палитры. Сами оттенки — у экрана (apps/desk/src/shared/brand.css); читаемость проверяет brand.palette.test.ts */
export const BRAND_COLORS = ['blue', 'indigo', 'violet', 'pink', 'red', 'orange', 'gold', 'green', 'teal', 'graphite'] as const;
export type BrandColor = (typeof BRAND_COLORS)[number];

/** Фон страницы входа: из набора или своя картинка */
export const BRAND_BACKDROPS = ['glow', 'plain', 'waves', 'dots', 'photo'] as const;
export type BrandBackdrop = (typeof BRAND_BACKDROPS)[number];

/** Лицо бизнеса — то, что видят и без входа: ничего, кроме этого, наружу не уходит */
export interface BrandView {
  slug: string;
  business: string;
  color: BrandColor;
  title: string;
  greeting: string;
  backdrop: BrandBackdrop;
  /** Адреса картинок; в адресе — отпечаток содержимого, поэтому браузер хранит их сколько угодно */
  logo: string | null;
  photo: string | null;
}

/** Окно настройки: заполнить можно и до подключения услуги — видно будет только после */
export interface BrandSettings {
  enabled: boolean;
  /** Ещё не настроено — предложение по названию бизнеса */
  saved: boolean;
  brand: BrandView;
}
