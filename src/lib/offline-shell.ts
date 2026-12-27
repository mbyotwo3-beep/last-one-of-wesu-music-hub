/**
 * Registering the offline shell cache.
 *
 * The app is an SSR WebView: no static index.html exists, so with the data off
 * the WebView cannot fetch a document and the app never starts. Every offline
 * feature — the encrypted vault, the offline-mode switch, the list snapshots —
 * lives inside the React tree, so all of them were unreachable offline. public/sw.js
 * caches the shell so the app can boot; this module makes sure it gets registered.
 *
 * WHY REGISTRATION IS DEFERRED AND GUARDED
 *
 *   - It runs after load so it never competes with first paint on a cold start,
 *     which matters on the 2-3GB phones this audience actually uses.
 *   - It is idempotent, because a re-register would throw away the warm cache
 *     and cost the listener their offline copy until the next page load.
 *   - A failure here is swallowed. Offline support is an enhancement; refusing
 *     to boot because a service worker would not register would be absurd.
 *   - Registered on the open web too — not just the native shell. Spotify
 *     style offline is the same experience on desktop and in the app, and the
 *     worker's scope IS our own deployment: network-first still means the
 *     live site is always what a connected listener gets.
 */

const REGISTERED = Symbol.for("wesu.sw.registered");

/**
 * The fresh-document escape hatch.
 *
 * The worker races a cached shell against the network (700ms budget) so a
 * repeat open paints instantly on a slow link. After a deploy that cached
 * shell is the PREVIOUS build: its hashed chunks no longer exist live
 * (verified: a dead hash returns 404 HTML), so play/preview/back — anything
 * that lazy-loads a chunk not already on the device — died at the root
 * boundary, and a plain location.reload() raced the same stale shell again
 * (TTFB here is routinely >700ms), so the heal re-served the fault.
 *
 * A navigation carrying ?wesu-fresh=… is never raced: the worker waits for
 * the live document and re-caches it under the clean URL. Every stale-shell
 * heal (error recovery, stale-bundle check, worker stale notice, Try again)
 * must go through reloadFresh(), never location.reload().
 */
export function freshReloadUrl(href: string, nowMs: number): string {
  const url = new URL(href);
  url.searchParams.set("wesu-fresh", String(nowMs));
  return url.toString();
}

export function reloadFresh(): void {
  try {
    window.location.replace(freshReloadUrl(window.location.href, Date.now()));
  } catch {
    window.location.reload();
  }
}

/** Drop the marker once we have landed, so it never rides into shares/history. */
function stripFreshMarker(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("wesu-fresh")) return;
    url.searchParams.delete("wesu-fresh");
    window.history.replaceState(window.history.state, "", url.toString());
  } catch {
    /* cosmetic only */
  }
}

/**
 * The worker tells us when a chunk request 404s — proof the running shell
 * predates the live deploy. Heal with one fresh navigation, guarded so a
 * genuinely broken deploy cannot loop the listener forever.
 */
function listenForStaleShell(): void {
  try {
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (!event.data || event.data.type !== "wesu:stale-shell") return;
      const KEY = "wesu:stale-shell-reload-at";
      try {
        const last = Number(sessionStorage.getItem(KEY) || 0);
        if (Date.now() - last < 60_000) return;
        sessionStorage.setItem(KEY, String(Date.now()));
      } catch {
        return; // unremembered auto-reload = loop risk; the boundary heals instead
      }
      reloadFresh();
    });
  } catch {
    /* enhancement only */
  }
}

function isNativeShell(): boolean {
  try {
    const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
    return !!w.Capacitor?.isNativePlatform?.();
  } catch {
    return false;
  }
}

/**
 * True when this build of the browser can actually serve from a cache.
 * Absent or unsupported, the app falls back to the branded error page.
 */
export function shellCacheSupported(): boolean {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator;
}

/**
 * Install the shell cache. Safe to call repeatedly.
 * Resolves true once a worker is controlling the page.
 */
export async function ensureShellCache(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (!shellCacheSupported()) return false;

  const g = window as unknown as Record<symbol, boolean | undefined>;
  if (g[REGISTERED]) return true;

  stripFreshMarker();
  listenForStaleShell();
  try {
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    // Ask for a worker update now rather than on the browser's schedule:
    // a new worker version purges the previous shell/asset caches, which is
    // exactly what a phone stuck on a pre-deploy shell needs.
    void reg.update().catch(() => {});
    g[REGISTERED] = true;
    return true;
  } catch {
    // A failed registration must never break the app. The next launch retries.
    return false;
  }
}

/**
 * Whether a shell copy is on the device — i.e. whether going offline will
 * actually work. Used to warn rather than to block: the first online launch
 * after install legitimately has no copy yet.
 */
export async function hasShellCopy(): Promise<boolean> {
  if (!shellCacheSupported()) return false;
  try {
    // Cache name carries the worker version (wesu-shell-v<N>); hardcoding a
    // version here silently reported "no copy" after every bump.
    for (const name of await caches.keys()) {
      if (!name.startsWith("wesu-shell-")) continue;
      const cache = await caches.open(name);
      if (await cache.match("/", { ignoreSearch: true })) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** True when the page is being served by the worker, i.e. this load is cached. */
export function servedFromCache(): boolean {
  try {
    return !!navigator.serviceWorker?.controller;
  } catch {
    return false;
  }
}

export { isNativeShell };
