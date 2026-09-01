const CACHE_NAME = 'luque-estoque-v5';

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './config.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/logo.png',
  './img/ardosia.webp',
  './fonts/cinzel-400.woff2',
  './fonts/cinzel-700.woff2',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // addAll e tudo-ou-nada: um recurso fora do ar impediria a instalacao.
      .then(cache => Promise.all(
        APP_SHELL.map(url => cache.add(url).catch(() => null))
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const sameOrigin = new URL(req.url).origin === self.location.origin;

  // Só guarda resposta boa. Sem isso, um 404 momentâneo do GitHub Pages entra
  // no cache e passa a ser servido offline para sempre, porque o network-first
  // só sobrescreve quando a rede responde.
  const cacheable = res => res && res.ok && res.status === 200;

  const store = (request, res) => {
    if (!cacheable(res)) return;
    const copy = res.clone();
    event.waitUntil(caches.open(CACHE_NAME).then(c => c.put(request, copy)));
  };

  if (sameOrigin) {
    // Network-first: evita o app ficar preso numa versao antiga apos deploy.
    event.respondWith(
      fetch(req)
        .then(res => {
          store(req, res);
          return res;
        })
        .catch(async () => {
          const hit = await caches.match(req) || await caches.match('./index.html');
          // A instalação tolera recurso que falhou, então os dois podem faltar.
          return hit || new Response(
            'Sem conexão e este recurso não está no cache.',
            { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
          );
        })
    );
  } else {
    // CDN versionada por URL: cache-first é seguro e funciona offline.
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        store(req, res);
        return res;
      }))
    );
  }
});

// --- PUSH ---

self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (e) {
    payload = { body: event.data ? event.data.text() : '' };
  }

  const title = payload.title || 'LuquEstoque';
  const options = {
    body: payload.body || 'Alguma medicação está acabando.',
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    tag: payload.tag || 'estoque-baixo',
    renotify: true,
    data: { url: payload.url || './index.html' }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || './index.html';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if ('focus' in client) return client.focus();
      }
      return self.clients.openWindow(target);
    })
  );
});
