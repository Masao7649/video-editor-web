/* Service worker cho Video Editor (PWA).
   Cache-first cho tài nguyên tĩnh, network-first cho điều hướng. */
const CACHE = 'video-editor-v13';
const CORE = ['./', 'index.html', 'app.js?v=13', 'style.css?v=13', 'manifest.json'];
const ICONS = ['icon-192.png', 'icon-512.png', 'icon-512-maskable.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(CORE).then(() => cache))
      // Icon có thể chưa có khi cài lần đầu: đừng để thiếu icon làm hỏng cả bộ nhớ đệm.
      .then((cache) => Promise.allSettled(ICONS.map((u) => cache.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const req = event.request;
  const url = new URL(req.url);
  // Mã app (app.js, index.html, điều hướng): ưu tiên mạng để luôn chạy bản
  // mới nhất (kể cả khi mở bằng link ?audio=...), rớt mạng thì dùng bản đã lưu.
  const isAppCode = req.mode === 'navigate'
    || url.pathname.endsWith('/app.js')
    || url.pathname.endsWith('/index.html');
  if (isAppCode) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('index.html')))
    );
  } else {
    // Tài nguyên tĩnh khác (icon, manifest): dùng bản đã lưu trước,
    // chưa có thì tải rồi lưu lại.
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        });
      })
    );
  }
});
