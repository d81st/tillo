/// <reference types="vite/client" />

/** Номер этой сборки экранов (vite.config.ts) */
declare const __TILLO_BUILD__: string;

interface ImportMetaEnv {
  readonly VITE_BRAND_NAME?: string;
  readonly VITE_BRAND_TAGLINE?: string;
}
