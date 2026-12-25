// Service Worker: macht die App schneller und lässt sie auch ohne Netz starten.
// songs.json und config.js werden immer zuerst frisch aus dem Netz geholt.
const CACHE = "musik-v15";
const FILES = ["./", "index.html", "style.css", "app.js", "filter.js", "spotify.js", "diag.js",
               "sortieren.html", "sortieren.js",
               "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== "GET") return;
  // Netz zuerst, bei Offline der gespeicherte Stand
  // Bei normalen Dateien den Browser-Cache umgehen, damit Updates sofort ankommen
  // (auch bei der Seite selbst: GitHub Pages erlaubt Browsern sonst 10 Minuten alte Kopien)
  e.respondWith(
    fetch(e.request.url, { cache: "no-cache" })
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
