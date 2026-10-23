/**
 * Browser build only: TaskFlow's service worker, emitted as web/dist/sw.js by
 * web/vite.config.mjs, which fills in the version and the list of files to precache.
 *
 * - The app itself (HTML, scripts, styles, fonts, icons) is cached at install time, so the
 *   Home Screen app opens even when the Mac is asleep or out of reach.
 * - The board document is always fetched from the Mac first. Only when that fails or takes
 *   too long is the last copy that arrived served instead, marked `x-taskflow-offline` so
 *   the page can say it is read-only.
 * - Saves and attachments always go to the network and are never cached.
 */

const VERSION = "__TASKFLOW_VERSION__";
const PRECACHE = JSON.parse("__TASKFLOW_PRECACHE__");

const APP_CACHE = `taskflow-app-${VERSION}`;
// Kept across app updates: the last board document the Mac sent.
const DATA_CACHE = "taskflow-data";
const NETWORK_TIMEOUT_MS = 4000;

const SCOPE = new URL("./", self.location.href);
const WORKSPACE_URL = new URL("api/workspace", SCOPE).href;
const INDEX_URL = SCOPE.href;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_CACHE);
      await cache.addAll(PRECACHE.map((path) => new URL(path, SCOPE).href));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("taskflow-app-") && key !== APP_CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

/** Like fetch, but gives up after NETWORK_TIMEOUT_MS so an asleep Mac can't stall the app. */
async function fetchWithTimeout(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Status codes `tailscale serve` answers with when it cannot reach the server on the Mac. */
function isGatewayFailure(response) {
  return response.status === 502 || response.status === 504;
}

async function workspaceResponse(request) {
  const cache = await caches.open(DATA_CACHE);
  try {
    const response = await fetchWithTimeout(request);
    if (response.ok) {
      await cache.put(WORKSPACE_URL, response.clone());
      return response;
    }
    if (!isGatewayFailure(response)) return response;
  } catch {
    // Offline, timed out, or the Mac is asleep: fall back to the last copy below.
  }

  const cached = await cache.match(WORKSPACE_URL);
  if (!cached) return Response.error();
  const headers = new Headers(cached.headers);
  headers.set("x-taskflow-offline", "1");
  return new Response(cached.body, { status: 200, headers });
}

async function pageResponse(request) {
  try {
    const response = await fetchWithTimeout(request);
    if (!isGatewayFailure(response)) return response;
  } catch {
    // Fall back to the cached app shell below.
  }
  return (await caches.match(INDEX_URL)) ?? Response.error();
}

async function appFileResponse(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(APP_CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  const path = url.pathname.slice(SCOPE.pathname.length);

  if (url.href === WORKSPACE_URL) {
    event.respondWith(workspaceResponse(request));
  } else if (path.startsWith("api/")) {
    return; // attachments and health checks: always live
  } else if (request.mode === "navigate") {
    event.respondWith(pageResponse(request));
  } else {
    event.respondWith(appFileResponse(request));
  }
});
