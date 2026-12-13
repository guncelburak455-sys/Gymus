const CACHE_NAME = 'gym-v0.8.97';

const ASSET_URLS = [
  'index.html',
  'manifest.json',
  'icon-192.png',
  'icon-512.png',
  'db.js',
  'components.js',
  'setup.js',
  'session.js',
  'analytics.js',
  'music.js',
  'chat.js',
  'leaderboard.js',
  'appearance.js',
  'sync.js',
  'sync-config.js',
  'https://cdn.jsdelivr.net/npm/vue@3.4.21/dist/vue.global.prod.js',
  'https://cdn.jsdelivr.net/npm/dexie@3.2.4/dist/dexie.min.js',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.2/dist/chart.umd.min.js',
  'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap',
];

self.addEventListener('install', event => {
  // cache: 'reload' bypasses the HTTP cache so a new version never stores stale files
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return Promise.allSettled(ASSET_URLS.map(url => cache.add(new Request(url, { cache: 'reload' })).catch(() => {})));
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  // Never cache sync API/auth traffic: it must always hit the network so a
  // stale cloud copy or session response can never be served from cache.
  // (The supabase-js library itself is a static CDN file and may be cached.)
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET'
      || url.hostname.endsWith('.supabase.co')
      || url.pathname.includes('/auth/v1/')
      || url.pathname.includes('/rest/v1/')) {
    return;
  }
  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        if (response && response.status === 200 && response.type !== 'opaque') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => new Response('Not found', { status: 404, statusText: 'Not Found' }));
    })
  );
});
