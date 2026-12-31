// Offline support: serve the app from a local copy instantly, and refresh that copy in the background
// after each launch. The copy only ever changes as a whole, once every file has arrived: refreshing file
// by file could, on a bad connection, leave half an old and half a new app, which may not start at all.
// Every download asks the server for the newest file ("no-cache" / "reload"), so a fresh publish is never
// hidden behind the browser's own short-term cache.
// Bump CACHE whenever you publish (and bump version.json + VERSION in js/app.js).
const CACHE = 'gym-log-v64';
const ASSETS = [
  './', 'index.html', 'css/styles.css',
  'js/app.js', 'js/store.js', 'js/seed.js', 'js/days.js', 'js/home.js', 'js/charts.js', 'js/sync.js', 'js/push.js', 'js/demo.js', 'js/tour.js', 'js/config.js', 'js/foods-db.js', 'js/barcode.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      // other apps published on the same site (github.io) keep their own copies
      .then(keys => Promise.all(keys.filter(k => k.startsWith('gym-log-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

let refreshing = null;
function refreshCopy() {
  return refreshing ||= (async () => {
    await new Promise(r => setTimeout(r, 3000)); // let the launch finish first
    const files = await Promise.all(ASSETS.map(async u => {
      const res = await fetch(u, { cache: 'no-cache' });
      if (!res.ok) throw new Error('missing ' + u);
      await res.clone().arrayBuffer(); // all of it, not just the start
      return [u, res];
    }));
    if (!(await caches.has(CACHE))) return; // a newer version took over meanwhile
    const cache = await caches.open(CACHE);
    await Promise.all(files.map(([u, res]) => cache.put(u, res)));
  })().catch(() => {}).finally(() => { refreshing = null; }); // offline or incomplete: keep the copy we have
}

self.addEventListener('message', e => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

// Lock-screen rest alerts. iPhone requires every push to show a notification, so always show one.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Rest over', {
    body: d.body || 'Time for your next set',
    tag: 'rest',
    renotify: true,
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => 'focus' in c);
    return open ? open.focus() : self.clients.openWindow('./');
  }));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return; // never touch cloud sync requests
  if (url.pathname.endsWith('/version.json')) return;                  // update checks always go to the network

  const forceFresh = req.cache === 'reload' || req.cache === 'no-store';
  if (req.mode === 'navigate') e.waitUntil(refreshCopy());
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = req.mode === 'navigate' ? 'index.html' : req;
    const cached = await cache.match(key, { ignoreSearch: true });
    if (cached && !forceFresh) return cached;
    const fresh = await fetch(url.href, { cache: forceFresh ? 'reload' : 'no-cache', credentials: 'same-origin' }).catch(() => null);
    if (fresh && (fresh.ok || !cached)) {
      if (!cached && fresh.ok) await cache.put(key, fresh.clone());
      return fresh;
    }
    if (!cached) return new Response('Offline', { status: 503 });
    const headers = new Headers(cached.headers);
    headers.set('x-offline-copy', '1'); // tells applyUpdate this isn't the new file
    return new Response(cached.body, { status: 200, headers });
  })());
});
