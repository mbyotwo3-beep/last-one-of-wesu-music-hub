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
 *   images      -> cache first + stale-while-revalidate, cross-origin only,
 *                  bounded, keyed with the signature stripped (covers are
 *                  public; a re-signed cover is the same bytes)
 *   audio       -> ONLY when the page registered that exact signed URL with
 *                  its entitlement kind (see media cache section below).
 *                  Unregistered audio is never intercepted.
 *   everything else (API, Supabase non-image, Lenco)
 *               -> NEVER cached. Purchase state must never come from a cache.
 *
 * Network-first for documents is deliberate: a listener online always gets the
 * live site, so a web fix reaches installed apps with no rebuild. The cache is
 * only ever the fallback.
 *
 * Signed audio URLs expire, and a preview URL points at the FULL file (the
 * 15s cap is client-side), so audio is never cached by URL shape alone. The
 * page registers each resolved URL with the kind the server authorised;
 * previews retain only a capped head segment, bought songs retain whole
 * under user+track with a fresh-entitlement requirement. Policy + rationale:
 * src/lib/media-cache-policy.ts (constants below must stay in sync).
 */

const VERSION = "v10";
const SHELL_CACHE = `wesu-shell-${VERSION}`;
const ASSET_CACHE = `wesu-assets-${VERSION}`;
const IMAGE_CACHE = "wesu-images-v1"; // decoupled: shell bumps must not wipe covers
// Retained audio survives shell version bumps (its own version, bumped only
// when the media entry format changes) — a web deploy must not wipe every
// listener's cached bought songs.
const MEDIA_CACHE = "wesu-media-v1";
const KEEP = new Set([SHELL_CACHE, ASSET_CACHE, IMAGE_CACHE, MEDIA_CACHE]);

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
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif|svg|bmp)$/i;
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
  if (!response) return;
  const type = response.headers.get("content-type") || "";
  if (response.status !== 200 || !type.includes("text/html")) {
    // Consume/cancel the body: an unread response holds its connection, and
    // install warms eight shell paths in parallel — a few 404s could stall
    // the whole install (worker never activates, shell never controls).
    try { await response.body?.cancel(); } catch { /* already closed */ }
    return;
  }
  try {
    const cache = await caches.open(SHELL_CACHE);
    const headers = new Headers(response.headers);
    headers.set("x-wesu-shell-at", String(Date.now()));
    await cache.put(request, new Response(response.clone().body, { status: 200, headers }));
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


// --- streaming media cache: previews (head only) + bought/free songs -----
//
// The page registers each server-minted signed URL with its kind before
// handing it to the player (src/lib/media-cache.ts). Registrations live in
// worker memory only: a worker restart forgets them and audio falls back to
// plain network streaming (signature-governed) until the page re-registers
// on the next resolve. Fail closed, never fail open.
//
// Constants mirror src/lib/media-cache-policy.ts — keep in sync (pinned by
// src/lib/__tests__/mediaCacheSw.test.ts).
const PREVIEW_HEAD_BYTES = 512 * 1024;
const PREVIEW_CACHE_BUDGET_BYTES = 32 * 1024 * 1024;
const FULL_CACHE_BUDGET_BYTES = 200 * 1024 * 1024;
const FULL_CACHE_MAX_ITEM_BYTES = 25 * 1024 * 1024;
const COVER_REVALIDATE_AFTER_MS = 24 * 60 * 60 * 1000;
const FULL_ENTITLEMENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const REGISTRATION_MAX_AGE_MS = 65 * 60 * 1000;
const MEDIA_KEY_ORIGIN = "https://wesu-media-cache.invalid";
const MEDIA_META_KEY = `${MEDIA_KEY_ORIGIN}/__meta__`;

/** url -> { trackId, kind, userId, registeredAt, entitlementCheckedAt } */
const mediaRegistrations = new Map();

function mediaCacheKey(reg) {
  const track = (reg.trackId || "").trim();
  if (!track) return null;
  if (reg.kind === "preview") return `preview/${encodeURIComponent(track)}`;
  if (reg.kind === "free") return `free/${encodeURIComponent(track)}`;
  if (reg.kind === "full") {
    const user = (reg.userId || "").trim();
    if (!user) return null;
    return `full/${encodeURIComponent(user)}/${encodeURIComponent(track)}`;
  }
  return null;
}

function mediaKeyUrl(key) {
  return `${MEDIA_KEY_ORIGIN}/${key}`;
}

function registrationFresh(reg, now) {
  const age = now - reg.registeredAt;
  return age >= 0 && age <= REGISTRATION_MAX_AGE_MS;
}

function mayServeCached(reg, now) {
  if (!registrationFresh(reg, now)) return false;
  if (reg.kind !== "full") return true;
  if (reg.entitlementCheckedAt == null) return false;
  const age = now - reg.entitlementCheckedAt;
  return age >= 0 && age <= FULL_ENTITLEMENT_MAX_AGE_MS;
}

/** Plan a range answer from a stored body (mirror of planRangeServe). */
function planRangeServe(rangeHeader, total) {
  const full = { status: 200, start: 0, end: Math.max(0, total - 1), total };
  if (total <= 0) return { status: 416, start: 0, end: -1, total };
  if (!rangeHeader) return full;
  const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!m) return full;
  const startRaw = m[1];
  const endRaw = m[2];
  if (startRaw === "" && endRaw === "") return full;
  if (startRaw === "") {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return full;
    return { status: 206, start: Math.max(0, total - suffix), end: total - 1, total };
  }
  const start = Number(startRaw);
  if (!Number.isFinite(start) || start >= total) {
    return { status: 416, start, end: total - 1, total };
  }
  const end = endRaw === "" ? total - 1 : Math.min(Number(endRaw), total - 1);
  if (!Number.isFinite(end) || end < start) return full;
  return { status: 206, start, end, total };
}

// --- LRU index (one small JSON entry inside the media cache) ---------------
async function loadMediaMeta(cache) {
  try {
    const hit = await cache.match(MEDIA_META_KEY);
    if (!hit) return { entries: {} };
    const parsed = await hit.json();
    if (parsed && typeof parsed.entries === "object" && parsed.entries) return parsed;
  } catch {
    /* corrupt index: rebuild from scratch, entries get re-adopted on put */
  }
  return { entries: {} };
}

async function saveMediaMeta(cache, meta) {
  try {
    await cache.put(
      MEDIA_META_KEY,
      new Response(JSON.stringify(meta), { headers: { "content-type": "application/json" } }),
    );
  } catch {
    /* quota: eviction degrades to insertion-order trimming, playback fine */
  }
}

/** Evict LRU within the entry's budget group (preview vs full/free). */
async function evictMedia(cache, meta, protectKey) {
  const groups = [
    { prefix: "preview/", budget: PREVIEW_CACHE_BUDGET_BYTES },
    { prefix: null, budget: FULL_CACHE_BUDGET_BYTES }, // full/ + free/
  ];
  for (const group of groups) {
    const inGroup = Object.entries(meta.entries).filter(([key]) =>
      group.prefix ? key.startsWith(group.prefix) : !key.startsWith("preview/"),
    );
    let total = inGroup.reduce((sum, [, e]) => sum + Math.max(0, e.bytes || 0), 0);
    if (total <= group.budget) continue;
    const byLru = inGroup.sort((a, b) => (a[1].lastUsedAt || 0) - (b[1].lastUsedAt || 0));
    for (const [key, entry] of byLru) {
      if (total <= group.budget) break;
      if (key === protectKey) continue;
      await cache.delete(mediaKeyUrl(key)).catch(() => {});
      delete meta.entries[key];
      total -= Math.max(0, entry.bytes || 0);
    }
  }
}

async function recordMediaEntry(cache, key, bytes) {
  const meta = await loadMediaMeta(cache);
  meta.entries[key] = { bytes, lastUsedAt: Date.now() };
  await evictMedia(cache, meta, key);
  await saveMediaMeta(cache, meta);
}

async function touchMediaEntry(cache, key) {
  const meta = await loadMediaMeta(cache);
  if (meta.entries[key]) {
    meta.entries[key].lastUsedAt = Date.now();
    await saveMediaMeta(cache, meta);
  }
}

/**
 * Retain a preview HEAD from a cloned stream: read at most
 * PREVIEW_HEAD_BYTES, then cancel our branch. The player's branch is
 * untouched. The stored response is a synthetic complete response holding
 * exactly the head — a 206 is never cache.put (the Cache API rejects
 * partial responses, and stitching partials corrupts).
 */
async function storePreviewHead(cache, key, clone, contentType) {
  if (!clone.body) return;
  const reader = clone.body.getReader();
  const chunks = [];
  let received = 0;
  try {
    while (received < PREVIEW_HEAD_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (received === 0) return;
  const head = new Uint8Array(Math.min(received, PREVIEW_HEAD_BYTES));
  let offset = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.byteLength, head.byteLength - offset);
    if (take <= 0) break;
    head.set(chunk.subarray(0, take), offset);
    offset += take;
  }
  await cache.put(
    mediaKeyUrl(key),
    new Response(head, {
      headers: {
        "content-type": contentType || "audio/mpeg",
        "x-wesu-media-kind": "preview-head",
        "x-wesu-cached-at": String(Date.now()),
      },
    }),
  );
  await recordMediaEntry(cache, key, head.byteLength);
}

/** Retain a complete bought/free song from a cloned 200 stream. */
async function storeFullSong(cache, key, clone, contentType, contentLength) {
  const headers = {
    "content-type": contentType || "audio/mpeg",
    "x-wesu-media-kind": "full",
    "x-wesu-cached-at": String(Date.now()),
  };
  if (contentLength != null) headers["content-length"] = String(contentLength);
  // If the listener skips/pauses and the element aborts the stream, this
  // put rejects and NO partial entry is kept. A later full listen fills it.
  await cache.put(mediaKeyUrl(key), new Response(clone.body, { headers }));
  let bytes = contentLength;
  if (bytes == null) {
    const stored = await cache.match(mediaKeyUrl(key));
    bytes = stored ? (await stored.blob()).size : 0;
  }
  await recordMediaEntry(cache, key, bytes);
}

async function handleMediaRequest(event, request, reg) {
  const now = Date.now();
  const key = mediaCacheKey(reg);
  if (!key || !registrationFresh(reg, now)) {
    mediaRegistrations.delete(request.url);
    return fetch(request);
  }
  let cache;
  try {
    cache = await caches.open(MEDIA_CACHE);
  } catch {
    return fetch(request);
  }

  const hit = await cache.match(mediaKeyUrl(key)).catch(() => null);
  if (hit) {
    if (!mayServeCached(reg, now)) {
      // Entitlement check too old to serve a bought song from disk: drop the
      // entry and let the (freshly minted, entitlement-checked) signed URL
      // stream from the network; the miss path re-retains it.
      await cache.delete(mediaKeyUrl(key)).catch(() => {});
    } else {
      let body;
      try {
        body = await hit.arrayBuffer();
      } catch {
        // Corrupt/truncated cache entry: rejecting respondWith would hand
        // the audio element a network error for a song the network can
        // still serve. Drop the entry and stream normally.
        await cache.delete(mediaKeyUrl(key)).catch(() => {});
        return fetch(request);
      }
      const plan = planRangeServe(request.headers.get("range"), body.byteLength);
      if (plan.status === 416 && reg.kind === "preview") {
        // Seeking beyond the retained head: pass the original request
        // through. The signature governs what the network returns, exactly
        // as it did before this cache existed.
        return fetch(request);
      }
      event.waitUntil(touchMediaEntry(cache, key));
      const headers = {
        "content-type": hit.headers.get("content-type") || "audio/mpeg",
        "accept-ranges": "bytes",
        "cache-control": "no-store",
      };
      if (plan.status === 416) {
        headers["content-range"] = `bytes */${plan.total}`;
        return new Response(null, { status: 416, headers });
      }
      const slice = body.slice(plan.start, plan.end + 1);
      headers["content-length"] = String(slice.byteLength);
      if (plan.status === 206) {
        headers["content-range"] = `bytes ${plan.start}-${plan.end}/${plan.total}`;
      }
      return new Response(slice, { status: plan.status, headers });
    }
  }

  // Miss. A mid-file range (seek into an uncached song) streams straight
  // through: we cannot assemble a complete body from slices we did not see,
  // and answering it from byte 0 would break the seek.
  const range = request.headers.get("range");
  const rangeStart = range ? /^bytes=(\d+)-/.exec(range.trim()) : null;
  const isSuffixRange = range ? /^bytes=-/.test(range.trim()) : false;
  if (isSuffixRange || (rangeStart && Number(rangeStart[1]) > 0)) {
    return fetch(request);
  }

  // Fetch the complete body once (no Range), tee it: one branch plays now,
  // the other is retained. Single download — caching never doubles data.
  // Mode/credentials mirror the player's request so CORS behaviour is
  // unchanged; an opaque (no-cors) response is returned as-is, unstored,
  // because we cannot verify what we received.
  let res;
  try {
    res = await fetch(request.url, {
      mode: request.mode === "no-cors" ? "no-cors" : "cors",
      credentials: request.credentials,
    });
  } catch {
    return fetch(request);
  }
  if (!res || res.status !== 200 || !res.body) return res;

  const contentType = res.headers.get("content-type");
  const lengthHeader = Number(res.headers.get("content-length"));
  const contentLength = Number.isFinite(lengthHeader) && lengthHeader > 0 ? lengthHeader : null;

  if (reg.kind === "preview") {
    const clone = res.clone();
    event.waitUntil(storePreviewHead(cache, key, clone, contentType).catch(() => {}));
    return res;
  }
  if (contentLength != null && contentLength > FULL_CACHE_MAX_ITEM_BYTES) return res;
  const clone = res.clone();
  event.waitUntil(storeFullSong(cache, key, clone, contentType, contentLength).catch(() => {}));
  return res;
}

async function purgeMediaUser(userId) {
  for (const [url, reg] of mediaRegistrations) {
    if (reg.userId === userId) mediaRegistrations.delete(url);
  }
  try {
    const cache = await caches.open(MEDIA_CACHE);
    const prefix = `full/${encodeURIComponent(userId)}/`;
    const meta = await loadMediaMeta(cache);
    for (const key of Object.keys(meta.entries)) {
      if (key.startsWith(prefix)) {
        await cache.delete(mediaKeyUrl(key)).catch(() => {});
        delete meta.entries[key];
      }
    }
    // Entries the index lost track of (corrupt meta) still get purged.
    for (const request of await cache.keys()) {
      if (request.url.startsWith(`${MEDIA_KEY_ORIGIN}/${prefix}`)) {
        await cache.delete(request).catch(() => {});
      }
    }
    await saveMediaMeta(cache, meta);
  } catch {
    /* best effort */
  }
}

async function purgeMediaTrack(trackId, userId) {
  const enc = encodeURIComponent(trackId);
  for (const [url, reg] of mediaRegistrations) {
    if (reg.trackId === trackId) mediaRegistrations.delete(url);
  }
  try {
    const cache = await caches.open(MEDIA_CACHE);
    const meta = await loadMediaMeta(cache);
    const doomed = Object.keys(meta.entries).filter(
      (key) =>
        key === `preview/${enc}` ||
        key === `free/${enc}` ||
        key.endsWith(`/${enc}`),
    );
    for (const key of doomed) {
      if (userId && key.startsWith("full/") && !key.startsWith(`full/${encodeURIComponent(userId)}/`)) {
        continue;
      }
      await cache.delete(mediaKeyUrl(key)).catch(() => {});
      delete meta.entries[key];
    }
    await saveMediaMeta(cache, meta);
  } catch {
    /* best effort */
  }
}

// --- cover art: signature-stripped key + stale-while-revalidate ------------
const SIGNATURE_PARAM = /^(x-amz-|x-goog-|response-|token$|signature$|expires$|awsaccesskeyid$|key-pair-id$|policy$)/i;

function normalizeCoverCacheKey(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const kept = [...url.searchParams.entries()]
      .filter(([name]) => !SIGNATURE_PARAM.test(name))
      .sort(([a], [b]) => a.localeCompare(b));
    const qs = kept.length
      ? `?${kept.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")}`
      : "";
    return `${url.origin}${url.pathname}${qs}`;
  } catch {
    return rawUrl;
  }
}

function coverNeedsRevalidate(hit) {
  const hints = connectionHints();
  if (hints && (hints.saveData || hints.effectiveType === "slow-2g" || hints.effectiveType === "2g")) {
    return false;
  }
  const cachedAt = Number(hit.headers.get("x-wesu-cached-at"));
  if (!Number.isFinite(cachedAt) || cachedAt <= 0) return false; // opaque/unknown age
  return Date.now() - cachedAt > COVER_REVALIDATE_AFTER_MS;
}

async function storeCover(cache, key, res) {
  if (res.status === 200) {
    const headers = new Headers(res.headers);
    headers.set("x-wesu-cached-at", String(Date.now()));
    await cache.put(key, new Response(res.clone().body, { status: 200, headers }));
  } else if (res.type === "opaque") {
    await cache.put(key, res.clone());
  } else {
    return;
  }
  void trimImageCache(IMAGE_CACHE_MAX);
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


/** Routes whose shell may paint instantly while the network refreshes it. */
const SHELL_RACE_PATHS = new Set([
  "/", "/browse", "/downloads", "/library", "/liked-songs", "/search",
  "/albums", "/artists", "/new-music", "/hot-tracks", "/must-have",
  "/songs", "/playlists", "/get-app",
]);
const SHELL_RACE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function shellRaceEligible(pathname) {
  return SHELL_RACE_PATHS.has(pathname);
}

function shellFreshEnough(cached) {
  const at = Number(cached.headers.get("x-wesu-shell-at"));
  return Number.isFinite(at) && at > 0 && Date.now() - at < SHELL_RACE_MAX_AGE_MS;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // --- registered audio: the ONLY audio this worker intercepts. The page
  // registered this exact signed URL with the kind the server authorised;
  // anything else (unregistered, expired registration) streams untouched.
  const mediaReg = mediaRegistrations.get(request.url);
  if (mediaReg) {
    event.respondWith(handleMediaRequest(event, request, mediaReg));
    return;
  }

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
        // Keyed with the signature stripped: covers are public, so a
        // re-signed URL for the same artwork must hit, not re-download.
        // (Audio never gets this treatment — see media cache section.)
        const coverKey = normalizeCoverCacheKey(request.url);
        const hit = (await cache.match(coverKey)) || (await cache.match(request));
        if (hit) {
          // Stale-while-revalidate: serve instantly, refresh in the
          // background only when stale and not on Data Saver / 2G.
          if (coverNeedsRevalidate(hit)) {
            event.waitUntil(
              (async () => {
                try {
                  const fresh = await fetch(request);
                  if (fresh && fresh.status === 200) await storeCover(cache, coverKey, fresh);
                } catch {
                  /* keep serving the stale cover */
                }
              })(),
            );
          }
          return hit;
        }
        try {
          const res = await fetch(request);
          // 200 = normal; opaque = cross-origin <img>/CSS load, which is how
          // covers are requested. Both are safe to reuse for artwork.
          if (res && (res.status === 200 || res.type === "opaque")) {
            // Clone synchronously, store in background: awaiting the
            // cache-put delayed delivering the cover to the page.
            try {
              event.waitUntil(storeCover(cache, coverKey, res.clone()).catch(() => {}));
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

  // Never intercept unregistered music, purchases, or the API.
  if (shouldNeverCache(url)) return;

  // --- navigation: the app shell. Apple Music pattern: a repeat open must
  // paint instantly from the phone, not wait out a 1.5s Zambian TTFB. The
  // network fetch starts FIRST and always runs to completion in the
  // background (updating the cached shell), so web fixes still land with no
  // rebuild; the cached copy is only served when the network is slower than
  // the race budget. Allowlisted public/listener routes only — auth,
  // checkout, admin and account pages always wait for the live server, and
  // entitlement/payment state is never read from the shell (client queries
  // revalidate it). A shell older than a day never wins the race.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        // ?wesu-fresh=… is the stale-shell heal: the page proved its shell
        // predates the live deploy, so this navigation must NOT race the
        // cached copy — waiting for the network is the whole point. The
        // fresh document is cached under the clean URL (marker stripped).
        const fresh = url.searchParams.has("wesu-fresh");
        const cleanUrl = new URL(url);
        cleanUrl.searchParams.delete("wesu-fresh");
        const shellRequest = fresh ? new Request(cleanUrl.toString()) : request;
        const network = fetch(request).then((res) => {
          try {
            event.waitUntil(putShell(shellRequest, res.clone()));
          } catch { /* shell cache is best-effort */ }
          event.waitUntil(deferredPrecache());
          return res;
        });
        // Prevent an unhandled rejection when the cache wins the race and
        // the background fetch later fails (offline mid-open).
        network.catch(() => {});
        let cached = null;
        try {
          const cache = await caches.open(SHELL_CACHE);
          cached =
            (await cache.match(request, { ignoreSearch: true })) ||
            (await cache.match("/", { ignoreSearch: true }));
        } catch (cacheErr) {
          console.warn("sw shell cache unavailable", cacheErr);
        }
        if (!fresh && cached && shellRaceEligible(url.pathname) && shellFreshEnough(cached)) {
          const hints = connectionHints();
          const constrained =
            hints && (hints.saveData || hints.effectiveType === "slow-2g" || hints.effectiveType === "2g");
          const budgetMs = constrained ? 250 : 700;
          const winner = await Promise.race([
            network.then((res) => ({ res })).catch(() => null),
            new Promise((ok) => setTimeout(() => ok(null), budgetMs)),
          ]);
          if (winner && winner.res) return winner.res;
          event.waitUntil(network.catch(() => {}));
          return cached;
        }
        try {
          return await network;
        } catch (err) {
          if (cached) return cached;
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
          if (res && res.status === 200) {
            void cache.put(request, res.clone());
            return res;
          }
          // A hashed JS/CSS file that 404s (the live server answers dead
          // hashes with 404 HTML) proves the running shell predates the
          // deploy. Purge the shell so no later navigation races it again,
          // tell the page to heal with a fresh navigation, and answer a
          // clean failure instead of HTML-as-script.
          if (/\.(js|css)$/i.test(url.pathname)) {
            event.waitUntil(
              (async () => {
                try {
                  await caches.delete(SHELL_CACHE);
                  const clients = await self.clients.matchAll({ type: "window" });
                  for (const client of clients) {
                    client.postMessage({ type: "wesu:stale-shell" });
                  }
                } catch { /* page-side recovery still heals */ }
              })(),
            );
            return new Response("", { status: 504, statusText: "Stale shell" });
          }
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

/** Page <-> worker messages: version probe + media cache control. */
self.addEventListener("message", (event) => {
  const data = event.data;
  if (data === "wesu:sw-version") {
    event.source?.postMessage({ version: VERSION });
    return;
  }
  if (!data || typeof data !== "object") return;
  if (data.type === "wesu:media-register") {
    // Only well-formed registrations from our own pages. A "full" song
    // without a user has no entitlement to key on and is refused here too
    // (the page-side policy refuses it first; defence in depth).
    if (typeof data.url !== "string" || !/^https?:\/\//i.test(data.url)) return;
    if (!["preview", "full", "free"].includes(data.kind)) return;
    if (typeof data.trackId !== "string" || !data.trackId) return;
    if (data.kind === "full" && !data.userId) return;
    // Refresh insertion order so eviction below drops the stalest, not a
    // just re-registered URL that happened to be inserted first.
    mediaRegistrations.delete(data.url);
    mediaRegistrations.set(data.url, {
      trackId: data.trackId,
      kind: data.kind,
      userId: data.userId ?? null,
      registeredAt: typeof data.registeredAt === "number" ? data.registeredAt : Date.now(),
      entitlementCheckedAt:
        typeof data.entitlementCheckedAt === "number" ? data.entitlementCheckedAt : null,
    });
    // Bound the registry: registrations expire within the hour anyway.
    // Stale-first, then oldest-first — the old purge-only bound let the
    // map grow without limit inside a busy hour (every queue advance
    // registers a fresh signed URL).
    if (mediaRegistrations.size > 200) {
      const now = Date.now();
      for (const [url, reg] of mediaRegistrations) {
        if (!registrationFresh(reg, now)) mediaRegistrations.delete(url);
      }
      while (mediaRegistrations.size > 200) {
        mediaRegistrations.delete(mediaRegistrations.keys().next().value);
      }
    }
    return;
  }
  if (data.type === "wesu:media-purge-user" && data.userId) {
    event.waitUntil(purgeMediaUser(data.userId));
    return;
  }
  if (data.type === "wesu:media-purge-track" && data.trackId) {
    event.waitUntil(purgeMediaTrack(data.trackId, data.userId ?? null));
  }
});

/**
 * Push notifications (Web Push / VAPID — see PUSH_NOTIFICATIONS.md).
 *
 * Payloads are JSON { title, body, url, tag } produced by the staff
 * broadcast in src/lib/push.functions.ts. Everything here is defensive:
 * a malformed or empty payload still shows a generic Wesu+ notification
 * (userVisibleOnly subscriptions must show one, or the browser may
 * revoke the subscription), and the click target is restricted to
 * same-origin paths so a payload can never open an external site.
 */
function pushTargetPath(raw) {
  if (typeof raw !== "string") return "/";
  const url = raw.trim();
  if (!url.startsWith("/") || url.startsWith("//") || url.startsWith("/\\")) return "/";
  if (/[\s\\\u0000-\u001f\u007f]/.test(url)) return "/";
  return url.slice(0, 300);
}

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    try {
      payload = { body: event.data ? event.data.text() : "" };
    } catch {
      payload = {};
    }
  }
  const title =
    typeof payload.title === "string" && payload.title.trim()
      ? payload.title.trim().slice(0, 80)
      : "Wesu+";
  const body =
    typeof payload.body === "string" && payload.body.trim()
      ? payload.body.trim().slice(0, 240)
      : "New music is waiting for you on Wesu+.";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/favicon.png",
      badge: "/favicon.png",
      tag: typeof payload.tag === "string" && payload.tag ? payload.tag : "wesu-push",
      data: { url: pushTargetPath(payload.url) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = pushTargetPath(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clients) {
        try {
          if (new URL(client.url).origin !== self.location.origin) continue;
        } catch {
          continue;
        }
        await client.focus();
        if ("navigate" in client) {
          try {
            await client.navigate(target);
          } catch {
            /* focus alone still lands the listener in the app */
          }
        }
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});

/**
 * The push service rotated this device's subscription. Re-subscribe with
 * the same applicationServerKey and tell open pages to re-save it against
 * the signed-in listener (the worker has no session of its own). If no
 * page is open, the profile page re-syncs on next visit
 * (syncWebPushSubscription in src/lib/push-client.ts).
 */
self.addEventListener("pushsubscriptionchange", (event) => {
  const key =
    event.oldSubscription && event.oldSubscription.options
      ? event.oldSubscription.options.applicationServerKey
      : null;
  if (!key) return;
  event.waitUntil(
    (async () => {
      try {
        await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
        const clients = await self.clients.matchAll({ type: "window" });
        for (const client of clients) {
          client.postMessage({ type: "wesu:push-resubscribed" });
        }
      } catch {
        /* next profile visit re-syncs or re-prompts */
      }
    })(),
  );
});
