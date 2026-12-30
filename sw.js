// Zorgt dat de app zonder internet werkt. Verhoog VERSIE bij elke nieuwe uitgave, ook in js/app.js.
const VERSIE = '1.4';
const APP = `my-brick-sets-app-${VERSIE}`;
const VAST = 'my-brick-sets-photos';          // foto's van je sets en van gezochte stukjes
const TIJDELIJK = 'my-brick-sets-viewed';   // laatst bekeken foto's
const MAX_TIJDELIJK = 300;
const BESTANDEN = ['./', 'index.html', 'stijl.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
  'js/app.js', 'js/db.js', 'js/logica.js', 'js/taal.js', 'js/xlsx.js', 'js/backup.js', 'js/sync.js', 'js/rebrickable.js', 'js/fflate.js'];

self.addEventListener('install', e => e.waitUntil(
  caches.open(APP).then(c => c.addAll(BESTANDEN.map(b => new Request(b, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith('my-brick-sets-app-') && n !== APP) await caches.delete(n);
  await self.clients.claim();
})()));
self.addEventListener('message', e => { if (e.data === 'vernieuw') self.skipWaiting(); });

async function foto(e) {
  const hit = await caches.match(e.request.url, { ignoreVary: true });
  if (hit) return hit;
  const r = await fetch(e.request);
  if (r.ok || r.type === 'opaque') {
    const kopie = r.clone();
    e.waitUntil((async () => {
      const c = await caches.open(TIJDELIJK);
      await c.put(e.request.url, kopie);
      const k = await c.keys();
      await Promise.all(k.slice(0, Math.max(0, k.length - MAX_TIJDELIJK)).map(x => c.delete(x)));
    })().catch(() => {}));
  }
  return r;
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (e.request.destination === 'image' && /(^|\.)rebrickable\.com$/.test(u.hostname)) return e.respondWith(foto(e));
  if (u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const c = await caches.open(APP);
    const hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    return hit || fetch(e.request);
  })());
});
