// Первым: ключи прежнего названия переносятся до того, как модули прочитают хранилище (вход, тема, корзина)
import './shared/storageMigrate';
// До React: переводчик браузера не должен ронять экран
import './shared/translateGuard';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import IdleGuard from './components/IdleGuard';
import { AuthProvider } from './shared/auth';
import { ConfirmProvider, ToastProvider } from './shared/ui';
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
import { applyTheme, getTheme } from './shared/theme';
import { TooltipProvider } from '@/components/ui/tooltip';

// Тема — до первой отрисовки, чтобы экран не мигал
applyTheme(getTheme());

// Service worker для PWA (установка на главный экран, работа при обрывах связи)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <TooltipProvider>
        <ToastProvider>
          <ConfirmProvider>
            <AuthProvider>
              <IdleGuard />
              <ErrorBoundary full>
                <App />
              </ErrorBoundary>
            </AuthProvider>
          </ConfirmProvider>
        </ToastProvider>
      </TooltipProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
