// Service worker: keeps the app shell available offline.
// Your data is never cached here (API calls are POSTs to Google and pass straight through);
// the last synced data lives in localStorage instead.
//
// After changing any file in web/, bump VERSION so phones pick up the new files.
const VERSION = 'et-v11';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/app.js',
  './js/api.js',
  './js/csv.js',
  './js/format.js',
  './js/mock.js',
  './js/money.js',
  './js/stats.js',
  './js/store.js',
  './js/ui.js',
  './js/views/accounts.js',
  './js/views/link.js',
  './js/views/budget.js',
  './js/views/figure.js',
  './js/budget.js',
  './js/charts.js',
  './js/views/cashflow.js',
  './js/views/components.js',
  './js/views/editor.js',
  './js/views/home.js',
  './js/views/inbox.js',
  './js/views/settings.js',
  './js/views/setup.js',
  './js/views/transactions.js',
  './icons/icon-192.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Same-origin GETs: answer from cache at once, refresh the cache in the background.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
      const network = fetch(req)
        .then((res) => { if (res.ok) cache.put(req, res.clone()); return res; })
        .catch(() => cached || (req.mode === 'navigate' ? cache.match('./index.html') : Response.error()));
      return cached || network;
    }),
  );
});
