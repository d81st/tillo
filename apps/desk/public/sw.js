/* Service worker Tillo.
   Оболочка — в кэше (открывается без сети), чтение данных — сначала сеть, при обрыве — последняя копия
   (пульт показывает последние данные с баннером «нет связи»). Авторизация и изменения данных — только сеть.
   Чтение — это GET по адресу /api/… и читающая серверная функция (POST /api/rpc/…, ответ с X-Tillo-Read: 1). */
const SHELL_CACHE = 'tillo-shell-v2';
const API_CACHE = 'tillo-api';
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

/** Копия из кэша помечается: её X-Server-Now устарел, и часы таймеров по нему не сверяются */
function markOffline(resp) {
  const headers = new Headers(resp.headers);
  headers.set('X-From-Cache', '1');
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers });
}

/**
 * Ключ копии для вызова функции: адрес + отпечаток тела (вход функции). В кэш кладётся как GET — Cache API не хранит POST.
 * Тело — только JSON: загрузка файла (multipart) — изменение, её не кэшируем.
 */
async function rpcKey(req, url) {
  const body = await req.clone().text();
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  const hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  return new Request(`${url.origin}${url.pathname}?in=${hex}`);
}

/** Серверная функция: сеть; ответ читающей функции — в кэш; без сети — последняя копия того же вызова или обрыв как есть */
function rpcResponse(req, url) {
  const key = rpcKey(req, url);
  return fetch(req)
    .then((resp) => {
      if (resp.ok && resp.headers.get('X-Tillo-Read') === '1') {
        const copy = resp.clone();
        key.then((k) => caches.open(API_CACHE).then((c) => c.put(k, copy)));
      }
      return resp;
    })
    .catch((err) =>
      key
        .then((k) => caches.match(k))
        .then((cached) => {
          if (cached) return markOffline(cached);
          throw err;
        }),
    );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.method === 'POST' && url.pathname.startsWith('/api/rpc/')) {
    // Вход и сессия — только сеть; загрузка файла — тоже
    if (url.pathname.startsWith('/api/rpc/auth/') || !(req.headers.get('content-type') ?? '').includes('json')) return;
    event.respondWith(rpcResponse(req, url));
    return;
  }
  if (req.method !== 'GET') return;

  if (url.pathname.startsWith('/api/')) {
    // Поток живых данных не кэшируется: он бесконечный, копия в кэш никогда бы не дописалась
    if (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/health') || url.pathname.startsWith('/api/live')) return;
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches.open(API_CACHE).then((c) => c.put(req, copy));
          }
          return resp;
        })
        .catch(() => caches.match(req).then((cached) => (cached ? markOffline(cached) : offlineJson()))),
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
