// The allowlist is also the phone's storage budget. No audio, project,
// invite, access redirect or answer belongs in the offline shell.
const PREFIX = 'empi-studio-shell-';
const SHELL = PREFIX+'v29';
const FILES = ['index.html','studio.css','studio.js','install.js','player.js','monitor.js','live.js','mixing.js','pads.js','live.css','tour.js','account.js','tokens.css','base.css',
  'manifest.webmanifest','img/icon-192.png','img/empi-neutral.png','img/empi-thoughtful.png',
  'img/empi-excited.png','vendor/qrcode.js','engine/engine.js','engine/mixspec.js','engine/worklet.js',
  'engine/empi_studio_engine.wasm'];
const base = self.registration.scope;
const assets = new Set(FILES.map((p) => new URL(p,base).href));
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(SHELL);
  await cache.addAll([...assets].map((u) => new Request(u,{credentials:'same-origin',redirect:'error',cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const {request} = e;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = request.url === base ? new URL('index.html',base).href : request.url;
  if (!assets.has(url)) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(request);
      if (res.ok && !res.redirected && res.type === 'basic') {
        const copy = res.clone();
        try { await (await caches.open(SHELL)).put(url,copy); } catch { /* quota may be exhausted */ }
      }
      return res;
    } catch {
      return (await (await caches.open(SHELL)).match(url)) || Response.error();
    }
  })());
});
