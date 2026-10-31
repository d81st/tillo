/**
 * Переход с прежнего названия (Game Club → Tillo): ключи хранилища браузера переносятся один раз,
 * чтобы никого не разлогинило и не пропали корзина, тема и выбранные фильтры.
 * gameclub_token → tillo_token, gameclub_sidebar_collapsed → tillo_sidebar_collapsed, gc.* → tillo.*, gc:* → tillo:*
 */
export function migrateStorageKeys(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) keys.push(k);
    }
    for (const k of keys) {
      const next = k.startsWith('gameclub_') ? `tillo_${k.slice(9)}` : k.startsWith('gc.') ? `tillo.${k.slice(3)}` : k.startsWith('gc:') ? `tillo:${k.slice(3)}` : null;
      if (!next) continue;
      const v = localStorage.getItem(k);
      if (v !== null && localStorage.getItem(next) === null) localStorage.setItem(next, v);
      localStorage.removeItem(k);
    }
  } catch {
    /* хранилище недоступно — переносить нечего */
  }
}

// Выполняется при импорте: main.tsx импортирует этот модуль первым
migrateStorageKeys();
