/** Цвета палитры. Сами оттенки — у экрана (apps/desk/src/shared/brand.css); читаемость проверяет brand.palette.test.ts */
export const BRAND_COLORS = ['blue', 'indigo', 'violet', 'pink', 'red', 'orange', 'gold', 'green', 'teal', 'graphite'] as const;
export type BrandColor = (typeof BRAND_COLORS)[number];

/** Те же цвета числом — для экранов, которые не читают brand.css (игровой ПК, там всегда темно). Совпадение проверяет brand.palette.test.ts */
export const BRAND_ACCENT: Record<BrandColor, string> = {
  blue: '#4f8cff', indigo: '#7c83ff', violet: '#a974ff', pink: '#ee5f9b', red: '#f2605c',
  orange: '#e07024', gold: '#c08a1e', green: '#2ea65a', teal: '#1fa3a3', graphite: '#7d8ba3',
};

/** Лицо бизнеса для программы, которая стоит у него на компьютерах: цвет и сам файл логотипа (PNG или JPEG) */
export interface BrandKit {
  accent: string;
  logo: { hash: string; data: string } | null;
}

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
