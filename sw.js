// 1. Garde une copie des fichiers de l'app pour qu'elle s'ouvre même avec un réseau capricieux.
//    Réseau d'abord : on a toujours la dernière version quand on est en ligne.
//    Les données (Supabase) ne passent pas par ici.
// 2. Reçoit les notifications envoyées par Supabase et les affiche, même app fermée.
const CACHE = 'cap-v14';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    // « no-cache » : le navigateur vérifie à chaque fois auprès du site qu'il a bien la dernière version
    // (sans ça, il garde les fichiers 10 minutes et une mise à jour n'apparaît pas tout de suite).
    fetch(request.url, { cache: 'no-cache' })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true })),
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* message sans contenu lisible */ }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Cap', {
      body: data.body || '',
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      tag: data.tag,
    }),
  );
});

// Un tap sur la notification ramène l'app au premier plan, ou l'ouvre.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => c.url.startsWith(self.registration.scope));
      return open ? open.focus() : self.clients.openWindow(self.registration.scope);
    }),
  );
});
