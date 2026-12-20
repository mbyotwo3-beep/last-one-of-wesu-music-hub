/**
 * Wesu+ offline shell cache.
 *
 * WHY THIS FILE EXISTS — the single biggest defect in the app until now
 *
 * The APK is a WebView pointed at https://www.wesuplus.com/. It is an SSR app:
 * there is NO static index.html anywhere in the project, because every page is
 * rendered by the server on request.
 *
 * That means with the data off, the WebView cannot fetch a document at all. It
 * shows Android's "Webpage not available" screen, and then the app does not
 * exist: no React, no IndexedDB, no encrypted vault, no offline-mode switch, no
 * cached lists. Everything built for offline was unreachable, because the thing
 * that would have rendered it could not start.
 *
 * The listener saw a dead app while offline and reasonably concluded downloads
 * were not being kept. They probably were — nothing could read them.
 *
 * Spotify does not have this problem because it is a native app with its own
 * local database and its own local UI. It never needs a network to draw a
 * screen. To match that from a WebView, the app shell itself has to be
 * available locally.
 *
 * WHAT THIS DOES
 *
 * Once a page has loaded successfully, its HTML and the hashed assets it needs
 * are cached. When the network then fails:
 *
 *   navigation  -> network first, fall back to the last good copy of that route
 *   /assets/*   -> cache first (filenames contain a content hash, so they are
 *                  immutable and a cached one is always correct)
 *   images      -> cache first, cross-origin only, bounded (covers and hero
 *                  banners were re-downloaded on every app start; the client
 *                  reuses the same resolved URL across reloads)
 *   everything else (API, Supabase non-image, Lenco, signed audio URLs)
 *               -> NEVER cached. Music bytes must not be served stale, and
 *                  purchase state must never come from a cache.
 *
 * Network-first for documents is deliberate: a listener online always gets the
 * live site, so a web fix reaches installed apps with no rebuild. The cache is
 * only ever the fallback.
 *
 * Signed audio URLs are single-use and expire, so they are excluded explicitly.
 */

const VERSION = "v7";
const SHELL_CACHE = `wesu-shell-${VERSION}`;
const ASSET_CACHE = `wesu-assets-${VERSION}`;
const IMAGE_CACHE = `wesu-images-${VERSION}`;
const KEEP = new Set([SHELL_CACHE, ASSET_CACHE, IMAGE_CACHE]);

/** Routes worth keeping a fallback copy of. */
const SHELL_PATHS = ["/", "/browse", "/downloads", "/library", "/liked-songs", "/search", "/albums", "/artists"];

/** Never cached, whatever they look like. */
const NEVER_CACHE = [
  /\/api\//,
  /supabase\.co/,
  /lenco/i,
  /\/storage\/v1\//,
  /\/signed-url/,
  /\.(mp3|m4a|aac|ogg|wav|opus)$/i,
];

function shouldNeverCache(url) {
  return NEVER_CACHE.some((re) => re.test(url.pathname) || re.test(url.href));
}

/** Hashed build output: safe to serve from cache forever. */
function isImmutableAsset(url) {
  return (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/assets/") ||
      /\.(js|css|woff2?|png|jpg|jpeg|webp|svg|ico)$/i.test(url.pathname))
  );
}

// --- cover/hero images: the YouTube-Music-style "artwork is just there" ---
// Covers, artist photos and hero banners were re-downloaded on EVERY app
// start: signed URLs are minted fresh per session, so each start busted any
// HTTP cache. Public bucket URLs and the app-kept URL mirror in
// localStorage (storage-url.ts) make the same URL come back after a
// reload — so the service worker can serve the bytes itself, cache-first.
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif|svg)$/i;
const IMAGE_CACHE_MAX = 300;

function isCacheableImageUrl(url) {
  if (!IMAGE_EXT.test(url.pathname)) return false;
  // Private (authenticating) Supabase objects: never serve from a cache.
  if (url.pathname.includes("/object/auth/")) return false;
  if (/\/api\//.test(url.pathname)) return false;
  if (/lenco/i.test(url.href) || url.href.includes("/signed-url")) return false;
  return true;
}

/** Bound the image cache (LRU-by-insertion): opaque responses can be padded. */
async function trimImageCache(max) {
  try {
    const cache = await caches.open(IMAGE_CACHE);
    const keys = await cache.keys();
    if (keys.length <= max) return;
    for (const key of keys.slice(0, keys.length - max)) {
      await cache.delete(key);
    }
  } catch {
    /* ignore */
  }
}

async function putShell(request, response) {
  // Only a real 200 HTML response is a usable shell. Caching a redirect, an
  // error page or a 404 would make the offline fallback worse than nothing.
  if (!response || response.status !== 200) return;
  const type = response.headers.get("content-type") || "";
  if (!type.includes("text/html")) return;
  try {
    const cache = await caches.open(SHELL_CACHE);
    await cache.put(request, response.clone());
  } catch {
    /* quota or private mode — offline fallback simply will not be available */
  }
}

/**
 * Cache every code file of this release, so any screen opens offline — not
 * only the ones visited while online. Failures are tolerated per file.
 *
 * PACED ON PURPOSE: right after a deploy every hashed filename changes, so the
 * first navigation re-fetches the whole ~160-file asset set. Fetching all of
 * them in parallel flooded the edge exactly while the hydrating page fired its
 * own first server-fn data calls, and those calls came back empty — the
 * "No music yet" Browse bug. The precache now waits a few seconds for the
 * page's data to land, then fetches three files at a time a beat apart, so it
 * always loses the race it used to win.
 */
/** Network Information hints, where the browser exposes them to workers. */
function connectionHints() {
  try {
    const c = self.navigator && self.navigator.connection;
    if (!c) return null;
    return { saveData: c.saveData === true, effectiveType: c.effectiveType };
  } catch {
    return null;
  }
}

// One bulk precache per worker lifetime. The navigation handler used to
// re-run this on EVERY navigation: the file loop was cache-matched, but
// the manifest itself was re-fetched (no-store) every time, competing
// with the page on a slow connection. A worker restart (the browser
// kills idle workers) or a fresh install re-arms it, and the runtime
// cache-first handler fills in anything a new deploy references in the
// meantime, so offline coverage does not depend on this running often.
let precacheDone = false;

async function precacheAllAssets() {
  if (precacheDone) return;
  // Data Saver / 2G-class: the full asset set is ~1.8MB of JS. Downloading
  // every screen (admin, artist studio included) unasked would burn the
  // listener's bundle; visited screens still runtime-cache below, so the
  // offline shell keeps working for what they actually use. The bulk
  // precache resumes by itself on a better connection / next visit.
  const hints = connectionHints();
  if (hints && (hints.saveData || hints.effectiveType === "slow-2g" || hints.effectiveType === "2g")) {
    return;
  }
  try {
    const res = await fetch("/offline-assets.json", { cache: "no-store" });
    if (!res.ok) return;
    const { files } = await res.json();
    if (!Array.isArray(files)) return;
    precacheDone = true;
    const cache = await caches.open(ASSET_CACHE);
    // 3G gets a gentler pace: one file at a time, longer beats.
    const slow = hints && hints.effectiveType === "3g";
    const CHUNK = slow ? 1 : 3;
    const GAP_MS = slow ? 300 : 150;
    for (let i = 0; i < files.length; i += CHUNK) {
      const slice = files.slice(i, i + CHUNK);
      await Promise.allSettled(
        slice.map(async (f) => {
          if (await cache.match(f)) return;
          const r = await fetch(f);
          if (r && r.status === 200) await cache.put(f, r);
        }),
      );
      await new Promise((ok) => setTimeout(ok, GAP_MS));
    }
  } catch {
    /* offline at install, or no manifest — page loads still fill the cache */
  }
}

/** Precache that never competes with the page's own first data calls. */
function deferredPrecache() {
  return (async () => {
    await new Promise((ok) => setTimeout(ok, 4000));
    await precacheAllAssets();
  })();
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // Warm the shell. Any single failure is tolerated: the real value is the
      // copy taken from normal navigation, which covers routes not listed here.
      await Promise.allSettled(
        SHELL_PATHS.map(async (path) => {
          const res = await fetch(new Request(path, { cache: "reload" }));
          await putShell(new Request(path), res);
        }),
      );
      await self.skipWaiting();
      // Install must not flood either: the page that triggered this install is
      // busy with its own first data calls.
      await deferredPrecache();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => !KEEP.has(n)).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // --- cover/hero images: cache first (cross-origin only). The app keeps
  // resolved image URLs in localStorage, so the SAME url is requested again
  // after a reload and a cached copy is always the right artwork. Same-origin
  // files stay with the hashed-asset cache below. Bounded by trimImageCache.
  if (url.origin !== self.location.origin && isCacheableImageUrl(url)) {
    event.respondWith(
      (async () => {
        let cache;
        try {
          cache = await caches.open(IMAGE_CACHE);
        } catch (cacheErr) {
          console.warn("sw image cache unavailable", cacheErr);
          try {
            return await fetch(request);
          } catch {
            return new Response("", { status: 504, statusText: "Offline" });
          }
        }
        const hit = await cache.match(request);
        if (hit) return hit;
        try {
          const res = await fetch(request);
          // 200 = normal; opaque = cross-origin <img>/CSS load, which is how
          // covers are requested. Both are safe to reuse for artwork.
          if (res && (res.status === 200 || res.type === "opaque")) {
            try {
              await cache.put(request, res.clone());
              void trimImageCache(IMAGE_CACHE_MAX);
            } catch {
              /* quota or put rejection — the network response still returns */
            }
          }
          return res;
        } catch (err) {
          return new Response("", { status: 504, statusText: "Offline" });
        }
      })(),
    );
    return;
  }

  // Never intercept music, purchases, or the API.
  if (shouldNeverCache(url)) return;

  // --- navigation: the app shell. Network first, cached copy as the fallback.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(request);
          await putShell(request, res);
          event.waitUntil(deferredPrecache());
          return res;
        } catch (err) {
          // The cache itself can fail to open (quota, private mode): the
          // original network error is still the honest answer then.
          try {
            const cache = await caches.open(SHELL_CACHE);
            const exact = await cache.match(request, { ignoreSearch: true });
            if (exact) return exact;
            // Fall back to "/" so a deep link still opens the app rather than a
            // dead end. The client-side router restores the intended route.
            const root = await cache.match("/", { ignoreSearch: true });
            if (root) return root;
          } catch (cacheErr) {
            console.warn("sw shell-fallback cache unavailable", cacheErr);
          }
          throw err;
        }
      })(),
    );
    return;
  }

  // --- hashed assets: cache first. A content-hashed file cannot go stale.
  if (isImmutableAsset(url)) {
    event.respondWith(
      (async () => {
        // A cache that cannot be created (quota, private mode) must degrade to
        // plain network fetching instead of failing the whole response.
        let cache;
        try {
          cache = await caches.open(ASSET_CACHE);
        } catch (cacheErr) {
          console.warn("sw asset cache unavailable", cacheErr);
          try {
            return await fetch(request);
          } catch {
            return new Response("", { status: 504, statusText: "Offline" });
          }
        }
        const hit = await cache.match(request);
        if (hit) return hit;
        try {
          const res = await fetch(request);
          if (res && res.status === 200) void cache.put(request, res.clone());
          return res;
        } catch (err) {
          // The shell may reference an asset that was never cached, because it
          // was pruned or the first load happened before this worker existed.
          // Falling through to the network here would throw again, so serve the
          // shell's own HTML rather than a browser error.
          // Never answer a script/style request with HTML: the browser rejects
          // it with a confusing MIME error. A clean failure lets the app show
          // its offline screen instead.
          return new Response("", { status: 504, statusText: "Offline" });
        }
      })(),
    );
  }
});

/** Let the page ask whether it is being served from cache. */
self.addEventListener("message", (event) => {
  if (event.data === "wesu:sw-version") {
    event.source?.postMessage({ version: VERSION });
  }
});
