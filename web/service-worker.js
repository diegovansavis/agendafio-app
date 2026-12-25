const CACHE_NAME = 'agendafio-v31';
const ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/icon.svg'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  if (!event.request.url.startsWith('http')) return;
  if (event.request.url.includes('/api/')) return;
  // Download do APK e checagem de versão: nunca interceptar.
  if (event.request.url.endsWith('.apk')) return;
  if (event.request.url.includes('version.json')) return;

  // Network-first: abrir o app sempre traz a interface nova publicada;
  // o cache só entra se estiver sem internet. (Antes era cache-first e a
  // tela ficava sempre uma abertura atrasada.)
  event.respondWith(
    fetch(event.request).then(networkResponse => {
      if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
        const copy = networkResponse.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy).catch(() => {}));
      }
      return networkResponse;
    }).catch(() =>
      caches.match(event.request).then(cached =>
        cached || new Response('', { status: 503, statusText: 'Service Unavailable' }))
    )
  );
});
