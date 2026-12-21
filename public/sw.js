/* PhysiX service worker — app-shell caching for PWA installs.
 * physix-shell-v13: never caches error responses (a poisoned 500 page can never stick),
 * auto-activates new versions immediately so deploys propagate on their own.
 */
const CACHE = "physix-shell-v13";
const SHELL = [
  "/",
  "/logo.png",
  "/icon-192.png",
  "/icon-512.png",
  "/manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // Cache each shell asset individually — one bad asset must never
      // abort the whole install (addAll fails atomically, cache() does not).
      .then((cache) =>
        Promise.allSettled(SHELL.map((u) => cache.add(u).catch(() => {})))
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      // Purge any poisoned error responses left in the current cache.
      const cache = await caches.open(CACHE);
      const requests = await cache.keys();
      await Promise.all(
        requests.map(async (req) => {
          const res = await cache.match(req);
          if (res && (!res.ok || res.status >= 400)) await cache.delete(req);
        })
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never touch the agent API, auth, hosting, sandbox previews or SSE streams.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/s/")) {
    return;
  }

  // The service worker file itself must always come from the network,
  // otherwise updates to this file would never be picked up.
  if (url.pathname === "/sw.js") return;

  // Static assets: cache-first, but only cache successful responses.
  if (
    url.pathname.startsWith("/_next/static/") ||
    SHELL.includes(url.pathname) ||
    /\.(png|jpg|jpeg|svg|ico|woff2?|css|js|webmanifest)$/.test(url.pathname)
  ) {
    event.respondWith(
      caches.match(request).then((hit) => {
        if (hit && hit.ok) return hit;
        return fetch(request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return res;
        });
      }),
    );
    return;
  }

  // Pages: network-first with cache fallback (offline shell).
  // Only successful responses are ever stored — an HTTP 500 from a bad deploy
  // is passed through to the browser and never poisons the cache.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() =>
          caches
            .match(request)
            .then((hit) => (hit && hit.ok ? hit : caches.match("/"))),
        ),
    );
  }
});
