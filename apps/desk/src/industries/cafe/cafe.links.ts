/** Ссылка на меню по QR (для гостя; t — стол) — общая для настроек (React) и наклеек (Solid) */
export const menuUrl = (token: string, tableId?: number) => `${window.location.origin}/m/${token}${tableId ? `?t=${tableId}` : ''}`;
