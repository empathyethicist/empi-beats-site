// EMPI Studio service worker: the app shell opens without a network; everything live (the API, media, projects)
// always comes from the network, so nothing EMPI made is ever served stale.
const SHELL = 'empi-studio-shell-v1';
const FILES = ['./', 'index.html', 'studio.css', 'studio.js', 'tokens.css', 'base.css', 'manifest.webmanifest', 'img/icon-192.png',
  'engine/engine.js', 'engine/core.js', 'engine/link.js', 'engine/mixspec.js', 'engine/offline.js', 'engine/plugins.js', 'engine/supercollider.js', 'engine/empi_studio_engine.wasm'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith('/studio/')) return;   // API and media: network only
  // The shell: network first (always the newest app), the cached copy when offline.
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(SHELL).then((s) => s.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request).then((m) => m || caches.match('index.html'))));
});
