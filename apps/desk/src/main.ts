// Первым: ключи прежнего названия переносятся до того, как модули прочитают хранилище (вход, тема, корзина)
import './shared/storageMigrate';
// До первой отрисовки: переводчик браузера не должен ронять экран
import './shared/translateGuard';
import { createComponent, render } from 'solid-js/web';
import { App } from './app/root.solid';
import { startSession } from './app/session';
// Шрифты лежат в самом приложении: быстрее, без чужих серверов и работают в офлайн-режиме
import '@fontsource-variable/manrope/wght.css';
import '@fontsource/unbounded/cyrillic-600.css';
import '@fontsource/unbounded/latin-600.css';
import '@fontsource/unbounded/cyrillic-700.css';
import '@fontsource/unbounded/latin-700.css';
import '@fontsource/jetbrains-mono/cyrillic-500.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/cyrillic-700.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import './index.css';
import { startBrand } from './shared/brand.look';
import { applyTheme, getTheme } from './shared/theme';
import { reloadForNewBuild } from './shared/update';

// Тема — до первой отрисовки, чтобы экран не мигал
applyTheme(getTheme());
startBrand();

// Service worker для PWA (установка на главный экран, работа при обрывах связи)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Файл раздела не загрузился — у вкладки старая сборка, а на сервере уже новая: перезагрузить один раз (shared/update.ts)
window.addEventListener('vite:preloadError', (e) => {
  if (reloadForNewBuild()) e.preventDefault();
});

// Вход поднимается сразу (refresh-cookie), приложение — на Solid с TanStack Router (app/root.solid.tsx)
startSession();
render(() => createComponent(App, {}), document.getElementById('root')!);
