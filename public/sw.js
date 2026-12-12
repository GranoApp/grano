// Service worker: guarda la interfaz para que la app abra sin conexión.
// Sube CACHE_VERSION cada vez que cambies archivos de public/ para que los móviles se actualicen.
const CACHE_VERSION = "v26";
const CACHE = `calorias-${CACHE_VERSION}`;
const SHELL = [
  "./",
  "index.html",
  "tokens.css",
  "styles.css",
  "app.js",
  "viz.js",
  "brand-dots.js",
  "config.js",
  "fasting.js",
  "i18n.js", "intro.js", "sound.js", "first.js",
  "icons/favicon.svg",
  "icons/ui.svg",
  "fonts/archivo.woff2",
  "fonts/instrument-serif.woff2",
  "fonts/instrument-serif-italic.woff2",
  "fonts/jetbrains-mono.woff2",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("calorias-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // La API y los recursos de otros dominios siempre van a la red.
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // Interfaz: primero la red (para recibir actualizaciones) y, sin conexión, la caché.
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
