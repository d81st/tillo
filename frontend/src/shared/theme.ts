/** Тема оформления: тёмная (по умолчанию) или светлая. Выбор хранится на этом устройстве. */
export type Theme = 'dark' | 'light';

const KEY = 'tillo.theme';
const META: Record<Theme, string> = { dark: '#0a0e14', light: '#f3f5f9' };

export function getTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META[t]);
}

export function setTheme(t: Theme) {
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* без хранилища тема держится до перезагрузки */
  }
  applyTheme(t);
}
