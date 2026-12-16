// The archive has its own small shell. It never caches music, enumerates
// private data or evicts Studio assets installed under the same hostname.
const CACHE = 'empibeats-archive-v6';
const SHELL = ['/','/archive/', '/css/style.css', '/img/empi-32.png', '/img/empi-neutral.png', '/img/empi-beats-symbol.svg'];
const ARCHIVE = new Set(SHELL.map((p) => new URL(p,self.location.origin).href));
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  await self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of ['empibeats-v1-shell','empibeats-v1-assets','empibeats-archive-v2','empibeats-archive-v3','empibeats-archive-v4','empibeats-archive-v5']) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !ARCHIVE.has(e.request.url)) return;
  e.respondWith(fetch(e.request).catch(async () => (await (await caches.open(CACHE)).match(e.request)) || Response.error()));
});
