/* Unknown Horizons Web — Lightweight PWA Service Worker
 * Strategy:
 * - Network-First for HTML navigations, manifest, and JSON data (always fresh deploys)
 * - Cache-First for immutable hashed Vite JS/CSS bundles and PWA icons
 * - Bypass API / WebSocket / external hosts & leave large atlases/audio to IndexedDB AssetCache
 */
const SHELL_CACHE = 'uh-web-shell-v1';
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('uh-web-shell-') && key !== SHELL_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept WebSockets, API endpoints, or large game atlases/audio (handled by IndexedDB AssetCache)
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.includes('/assets/atlases/') ||
    url.pathname.includes('/assets/audio/')
  ) {
    return;
  }

  // Cache-First for hashed Vite JS/CSS assets and static icons
  const isStaticAsset =
    /\/assets\/[^/]+\.(js|css|woff2?)$/i.test(url.pathname) ||
    /\/(icon-192|icon-512|apple-touch-icon)\.png$/i.test(url.pathname);

  if (isStaticAsset) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            void caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
          }
          return res;
        });
      }),
    );
    return;
  }

  // Network-First for HTML navigations & manifest
  if (req.mode === 'navigate' || url.pathname.endsWith('.webmanifest')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            void caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((c) => c || caches.match('./index.html'))),
    );
  }
});
