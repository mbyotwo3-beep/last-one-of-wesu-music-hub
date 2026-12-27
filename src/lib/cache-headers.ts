/**
 * Browser + CDN/edge cache policy for public Wesu+ pages.
 *
 * Static hashed assets (/assets/*, 1y immutable), logos/images (1d + SWR),
 * favicon and manifest are pinned in vercel.json and already serve HIT from
 * Vercel's edge. SSR HTML was the gap: vercel.json s-maxage alone left every
 * page a MISS (function responses don't inherit it), so repeat visits paid a
 * full SSR round-trip. These headers are set on the response itself:
 *  - browser: 60s fresh, then stale-while-revalidate (instant repeat paint,
 *    background refresh; the service worker still network-races navigations)
 *  - Vercel CDN: 5min fresh at the edge near the listener, 1h SWR
 * Only anonymous GETs of allowlisted public catalogue/marketing pages.
 * Auth, checkout, admin, account, API and server-fn responses never match.
 */
export const PUBLIC_PAGE_PATHS = new Set([
  "/",
  "/browse",
  "/albums",
  "/artists",
  "/songs",
  "/playlists",
  "/labels",
  "/new-music",
  "/hot-tracks",
  "/must-have",
  "/mood",
  "/recently-added",
  "/collabs",
  "/podcast",
  "/get-app",
  "/become-artist",
  "/apply-label",
  "/contact",
  "/privacy",
  "/terms",
  "/terms-listener",
  "/terms-artist",
  "/delete-account",
]);

const PUBLIC_DETAIL = /^\/(albums|artists|songs|playlists|labels)\/[^/]+$/;

export const BROWSER_PAGE_CACHE = "public, max-age=60, stale-while-revalidate=600";
export const EDGE_PAGE_CACHE = "public, s-maxage=300, stale-while-revalidate=3600";

export function isPublicCacheablePage(request: Request, response: Response): boolean {
  if (request.method !== "GET" || response.status !== 200) return false;
  if (request.headers.has("authorization")) return false;
  // Any cookie may carry session state; shared edge copies are anonymous-only.
  // Signed-in repeat visits still paint instantly via the SW shell race.
  if (request.headers.has("cookie")) return false;
  if (response.headers.has("set-cookie")) return false;
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) return false;
  let pathname: string;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return false;
  }
  if (pathname.includes("/_serverFn/") || pathname.startsWith("/api/")) return false;
  return PUBLIC_PAGE_PATHS.has(pathname) || PUBLIC_DETAIL.test(pathname);
}

export function withPublicPageCache(request: Request, response: Response): Response {
  if (!isPublicCacheablePage(request, response)) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", BROWSER_PAGE_CACHE);
  headers.set("cdn-cache-control", EDGE_PAGE_CACHE);
  headers.set("vercel-cdn-cache-control", EDGE_PAGE_CACHE);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
