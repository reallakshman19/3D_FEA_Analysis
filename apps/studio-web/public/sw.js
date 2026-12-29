// Scope and build-specific cache; never delete caches belonging to other apps.
const scope = new URL(self.registration.scope);
const prefix = "g3d-studio:" + encodeURIComponent(scope.href) + ":";
const CACHE_NAME = prefix + "__G3D_BUILD_VERSION__";
const shell = ["./", "./index.html", "./manifest.webmanifest"].map(p => new URL(p, scope).href);
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(shell)));
  self.skipWaiting();
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(prefix) && k !== CACHE_NAME).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== scope.origin || !url.href.startsWith(scope.href)) return;
  // A runtime manifest is an identity assertion, not an offline asset.
  const relative = url.pathname.slice(scope.pathname.length);
  if (req.cache === "no-store" || req.cache === "reload" || relative.startsWith("quadratic-runtime/") || relative.endsWith("manifest.json")) return;
  // Only Vite fingerprinted assets and the exact application shell are ours.
  const immutable = /^assets\/[^/]+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/.test(relative);
  if (!immutable && !shell.includes(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (immutable) {
      const hit = await cache.match(req);
      if (hit) return hit;
    }
    try {
      const response = await fetch(req);
      if (response.ok && response.type === "basic") await cache.put(req, response.clone());
      return response;
    } catch (err) {
      const hit = await cache.match(req);
      if (hit) return hit;
      throw err;
    }
  })());
});
