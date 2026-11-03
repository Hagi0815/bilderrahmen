// Service Worker für die Rahmen-Anzeige.
// - Bilder, die eine /frame/-Seite lädt, werden dauerhaft gecacht (cache-first)
// - Die Playlist kommt network-first; ist der Server weg, läuft die letzte bekannte weiter
// - Nach jeder erfolgreichen Playlist werden Bilder aus dem Cache entfernt, die nicht mehr drin sind
// Videos (.mp4) werden bewusst nicht gecacht: der Browser lädt sie per Range-Anfrage.
const IMG_CACHE = 'frame-images-v2';
const LIST_CACHE = 'frame-playlist-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => ![IMG_CACHE, LIST_CACHE].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const fromFrame = (req.referrer || '').includes('/frame/');

  if (url.pathname.startsWith('/api/files/display/') && url.pathname.endsWith('.webp') && fromFrame) {
    e.respondWith(cacheFirst(req));
  } else if (/^\/api\/frames\/\d+\/playlist$/.test(url.pathname)) {
    e.respondWith(playlistNetworkFirst(req));
  }
});

async function cacheFirst(req) {
  const cache = await caches.open(IMG_CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function playlistNetworkFirst(req) {
  const cache = await caches.open(LIST_CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) {
      cache.put(req, res.clone());
      prune(await res.clone().json()).catch(() => {});
    }
    return res;
  } catch (err) {
    const hit = await cache.match(req);
    if (hit) return hit;
    throw err;
  }
}

async function prune(data) {
  const keep = new Set((data.images || []).map((i) => new URL(i.url, self.location.origin).pathname));
  const cache = await caches.open(IMG_CACHE);
  for (const req of await cache.keys()) {
    if (!keep.has(new URL(req.url).pathname)) await cache.delete(req);
  }
}
