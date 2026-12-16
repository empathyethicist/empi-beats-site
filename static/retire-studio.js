// The Studio moved to its own host. Leave the archive's worker alone.
self.addEventListener('install',(event)=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',(event)=>event.waitUntil((async()=>{
  if (self.location.hostname !== 'empibeats.com' && self.location.hostname !== 'www.empibeats.com') return;
  for (const name of await caches.keys()) if (name.startsWith('empi-studio-shell-')) await caches.delete(name);
  await self.registration.unregister();
})()));
