const CACHE_NAME = 'gelengi-v7';
const APP_SHELL = ['/logo.svg', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

const CACHEABLE_API_PREFIXES = ['/api/curriculum', '/api/highyield', '/api/flashcards/decks', '/api/oral/questions'];

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js' || url.pathname === '/manifest.webmanifest') return;

  // Önbellekli TTS ses dosyaları: Cache-first (sadece tam 200 yanıtları önbelleğe al)
  if (url.pathname.startsWith('/api/tts/cache/')) {
    if (request.headers.has('range')) return;
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const networkRes = await fetch(request);
        if (networkRes.status === 200 && networkRes.type === 'basic') {
          cache.put(request, networkRes.clone());
        }
        return networkRes;
      })
    );
    return;
  }

  // API: Network-first (çevrimdışıysa önbellekten dön)
  if (url.pathname.startsWith('/api/')) {
    const isCacheableApi = CACHEABLE_API_PREFIXES.some((p) => url.pathname.startsWith(p));
    if (!isCacheableApi) return;
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const networkRes = await fetch(request);
          if (networkRes.ok) {
            cache.put(request, networkRes.clone());
          }
          return networkRes;
        } catch {
          const cached = await cache.match(request);
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // HTML / Navigasyon: Network-first (her zaman güncel index.html + güncel JS hash'leri)
  const isDocument =
    request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/index.html';

  if (isDocument) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const networkRes = await fetch(request);
          if (networkRes.ok) {
            cache.put('/index.html', networkRes.clone());
          }
          return networkRes;
        } catch {
          const cached = (await cache.match(request)) || (await cache.match('/index.html'));
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // Hash'li /assets/*, /icons/*, /logo.svg, /manifest.webmanifest -> Cache-first
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, copy));
        }
        return res;
      });
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('/');
      }
      return undefined;
    })
  );
});
