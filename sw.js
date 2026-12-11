const CACHE_NAME = 'swinglab-v1.2.4';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './js/app.js',
  './js/analyzer.js',
  './js/metrics.js',
  './js/overlay.js',
  './js/compare.js',
  './js/storage.js',
  './js/gdrive.js',
  './js/gemini.js',
  './js/diagrams.js',
  './assets/diagrams/driver_upper.jpg',
  './assets/diagrams/iron_handfirst.jpg',
  './assets/diagrams/head_axis.jpg',
  './assets/diagrams/release_p8.jpg',
  './assets/diagrams/dtl_buttline.jpg',
  './assets/diagrams/dtl_shallowing.jpg',
  './icons/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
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

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Only cache same-origin GET requests; never intercept API/CDN calls
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((res) => {
        const clone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
