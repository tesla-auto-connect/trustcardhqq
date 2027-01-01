// GitHub Pages serves /sw.js from its CDN cache for hours, so the registration
// asks for a versioned URL. Deriving the cache name from that version means one
// bump in owner.js (SW_ASSET_VERSION) invalidates the worker, the precache and
// every stale shell file in one step.
const SW_VERSION = new URL(self.location.href).searchParams.get("v") || "50";
const CACHE_NAME = `swiftfind-shell-v${SW_VERSION}`;
const CORE_ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/favicon.png",
  "/vendor/qrcode.js",
  "/data/listings.json",
  "/supabase/config.js",
  "/supabase/client.js",
  "/supabase/db.js?v=11",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-512-maskable.png",
  "/icons/apple-touch-icon.png"
];

// The app shell, the modules it imports and the directory feed must never be
// served stale: a cached owner.js would keep a mobile Chrome user on an old
// build until the next version bump. Images and icons stay cheap to revalidate.
const NETWORK_FIRST_PATHS = new Set(["/", "/index.html", "/manifest.json", "/data/listings.json"]);
const NETWORK_FIRST_EXTENSIONS = [".js", ".mjs", ".css", ".html", ".json", ".webmanifest"];

function isNetworkFirst(url, request) {
  if (request.mode === "navigate") return true;
  if (NETWORK_FIRST_PATHS.has(url.pathname)) return true;
  return NETWORK_FIRST_EXTENSIONS.some(extension => url.pathname.endsWith(extension));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (url.pathname === "/sitemap.xml" || url.pathname === "/robots.txt") return;
  event.respondWith(isNetworkFirst(url, request) ? networkFirst(request) : staleWhileRevalidate(request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === "navigate") {
      const shell = await cache.match("/index.html", { ignoreSearch: true });
      if (shell) return shell;
    }
    return new Response("Offline", { status: 503, statusText: "Offline" });
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, { ignoreSearch: true });
  const network = fetch(request)
    .then(async (response) => {
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return cached || (await network) || new Response("Offline", { status: 503, statusText: "Offline" });
}
