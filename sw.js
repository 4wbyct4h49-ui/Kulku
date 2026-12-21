// Opens the app instantly and without a connection. Live data (Föli, weather, routes) always goes to the network.
// The version comes from the registration URL (sw.js?v=N), so every release gets a fresh cache.
const V = new URL(self.location).searchParams.get('v') || '0', CACHE = 'misny-' + V;
const FILES = ['./', `style.css?v=${V}`, `app.js?v=${V}`, `bus3d.js?v=${V}`, `bus3dmap.js?v=${V}`, `sky.js?v=${V}`, `buildings.js?v=${V}`, `roofs3d.js?v=${V}`,
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/three.min.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'no-cache' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('misny-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// The page itself: the newest version when the network answers in time, otherwise the saved one.
async function page(req) {
  const c = await caches.open(CACHE);
  const net = fetch(req).then(r => { if (r.ok) c.put('./', r.clone()); return r; });
  net.catch(() => {});
  const late = new Promise(ok => setTimeout(ok, 2500)).then(() => c.match('./'));
  try { return (await Promise.race([net, late])) || await net; }
  catch { return (await c.match('./')) || Response.error(); }
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/api/')) return;
  if (e.request.mode === 'navigate') { e.respondWith(page(e.request)); return; }
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});
