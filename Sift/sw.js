/* Sift service worker: precache the app shell, then serve it offline. */
const CACHE_VERSION = 'sift-9b625e60a8';
const PRECACHE_PATHS = [
  "./assets/index-B2DrS4_h.css",
  "./assets/index-D3SI_Es7.js",
  "./favicon.ico",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/icon.svg",
  "./index.html",
  "./manifest.webmanifest"
];
const SCOPE_URL = self.registration.scope;
const SCOPE_PATH = new URL(SCOPE_URL).pathname;
const INDEX_URL = new URL('./index.html', SCOPE_URL).href;

function scopedUrl(path) {
  return new URL(path, SCOPE_URL).href;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      await Promise.all(
        PRECACHE_PATHS.map(async (path) => {
          try {
            const url = scopedUrl(path);
            const response = await fetch(url, { cache: 'reload' });
            if (response && response.ok) await cache.put(url, response);
          } catch {
            // Ignore a failed precache entry.
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('sift-') && key !== CACHE_VERSION)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Google APIs, YouTube embeds and every other external host stay network-only.
  if (url.origin !== self.location.origin) return;

  // This worker only handles its own subpage.
  if (!url.pathname.startsWith(SCOPE_PATH)) return;

  // App page loads: network first, cached shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response && response.ok) {
            const cache = await caches.open(CACHE_VERSION);
            await cache.put(INDEX_URL, response.clone());
          }
          return response;
        } catch {
          const cache = await caches.open(CACHE_VERSION);
          const cached = await cache.match(INDEX_URL);
          return cached || Response.error();
        }
      })(),
    );
    return;
  }

  // Built files and icons: cache first, then network.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(request);
      if (cached) return cached;

      try {
        const response = await fetch(request);
        if (response && response.ok) {
          await cache.put(request, response.clone());
        }
        return response;
      } catch {
        return Response.error();
      }
    })(),
  );
});
