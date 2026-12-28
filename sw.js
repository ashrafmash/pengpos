/* Pengpos service worker — the whole app is cached so it runs with no network. */
const VERSION = 'pengpos-1.4.0-phone-1';
const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/engine.js',
  'js/core.js',
  'js/icons.js',
  'js/install.js',
  'js/barcode.js',
  'js/attachments.js',
  'js/views-pos.js',
  'js/import.js',
  'js/views-catalog.js',
  'js/views-categories.js',
  'js/views-people.js',
  'js/views-ops.js',
  'js/views-more.js',
  'js/views-stocktake.js',
  'js/views-expiry.js',
  'js/views-reports.js',
  'js/views-admin.js',
  'js/app.js',
  'fonts/NotoSansArabic-Regular.ttf',
  'fonts/NotoSansArabic-Bold.ttf',
  'img/penguin.svg',
  'img/icon-192.png',
  'img/icon-512.png',
  'img/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(VERSION)
      .then((c) => c.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/') || url.pathname.includes('/print/')) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put('index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
    )
  );
});
