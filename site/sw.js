const CACHE_NAME = 'ata-ibjp-v1.1.1';
const SHELL_ASSETS = [
  './',
  './manifest.webmanifest',
  './shared/styles.css?v=1.0.0',
  './shared/config.js?v=1.0.0',
  './shared/core.js?v=1.0.0',
  './shared/qrcode-mini.js?v=1.0.0',
  './assets/logo-claro.png',
  './assets/logo-escuro.png',
  './assets/favicon.png',
  './assets/icon-192.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Nunca cacheia chamadas de API (GAS ou /api local)
  if (url.pathname.includes('/api') || url.hostname.includes('script.google.com') || url.hostname.includes('script.googleusercontent.com')) {
    return;
  }
  event.respondWith(
    fetch(req)
      .then(res => {
        if (res && res.status === 200 && url.origin === self.location.origin) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
