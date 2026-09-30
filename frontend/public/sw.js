/* Service worker Game Club.
   Оболочка — в кэше (открывается без сети), API GET — сначала сеть, при обрыве — последняя копия
   (пульт показывает последние данные с баннером «нет связи»). Авторизация и изменения данных — только сеть. */
const SHELL_CACHE = 'gameclub-shell-v2';
const API_CACHE = 'gameclub-api';
const SHELL = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== API_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function offlineJson() {
  return new Response(JSON.stringify({ error: 'Нет связи с сервером', code: 'OFFLINE' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json' },
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    if (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/health')) return;
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches.open(API_CACHE).then((c) => c.put(req, copy));
          }
          return resp;
        })
        .catch(() => caches.match(req).then((cached) => cached ?? offlineJson())),
    );
    return;
  }

  // Хэшированные ассеты не меняются — сначала кэш
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ??
          fetch(req).then((resp) => {
            const copy = resp.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
            return resp;
          }),
      ),
    );
    return;
  }

  // Навигация и прочая статика: сеть → кэш → (для навигации) оболочка из кэша
  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp.ok) {
          const copy = resp.clone();
          caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
        }
        return resp;
      })
      .catch(() => caches.match(req).then((cached) => cached ?? (req.mode === 'navigate' ? caches.match('/') : undefined))),
  );
});
