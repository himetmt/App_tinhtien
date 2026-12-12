// Service worker: giúp app mở được khi mất mạng.
// Chỉ lưu các file của chính app; Firebase (đồng bộ) luôn đi thẳng ra mạng.
const CACHE = "bills-shell-v4";
const SHELL = [
  "./", "index.html", "mobile.html", "view-switch.js", "data.js",
  "ui-desktop.js", "ui-mobile.js", "select-menu.js", "style-desktop.css", "style-mobile.css",
  "manifest.webmanifest", "icon-192.png", "icon-512.png",
  "icon-maskable-512.png", "apple-touch-icon.png", "header-icon.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith("bills-shell-") && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Ưu tiên bản mới từ mạng (để cập nhật code ngay), mất mạng thì dùng bản đã lưu.
self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Font Google: lưu lại để mất mạng vẫn đúng font (ưu tiên bản đã lưu).
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(
      caches.open(CACHE).then(cache =>
        cache.match(req).then(hit =>
          hit ||
          fetch(req).then(res => {
            if (res.ok || res.type === "opaque") cache.put(req, res.clone());
            return res;
          })
        )
      )
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match("index.html")))
  );
});
