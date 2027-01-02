/* Violin Trainer 3.1 PWA Service Worker — Offline-capable with instant hot-update on new deployments. */
const CACHE_NAME = "xianyin-pwa-v3.2.1";
const PRECACHE = [
  "./",
  "./index.html",
  "./style.css",
  "./version.js",
  "./manifest.webmanifest",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./vendor/abcjs-basic-min.js",
  "./vendor/pitchy.js",
  "./scan.js",
  "./score.js",
  "./scales.js",
  "./analysis.js",
  "./sync.js",
  "./updater.js",
  "./tuner_ui.js",
  "./scale_ui.js",
  "./editor.js",
  "./studio.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE.map(path => new Request(path, {cache: "reload"})))).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("xianyin-pwa-") && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never serve stale version.json from cache
  if (url.pathname.endsWith("/version.json")) {
    event.respondWith(fetch(req, { cache: "no-store" }).catch(() => caches.match(req)));
    return;
  }
  // Network-first for core app assets so iPhone/iPad users always get latest version automatically when online,
  // with seamless offline fallback when practicing without internet.
  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.status === 200 && resp.type === "basic") {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return resp;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === "navigate" ? caches.match("./index.html") : undefined)))
  );
});
