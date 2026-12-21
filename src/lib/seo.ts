/**
 * Canonical SEO origin + helpers for Wesu+ (wesuplus.com).
 *
 * Live host behaviour (verified 2026-12-21): the apex 308-redirects to
 * https://www.wesuplus.com, so www is the canonical host. Every canonical,
 * sitemap <loc> and og:url must use this origin — a relative canonical or
 * an apex URL is what Search Console reports as "duplicate without
 * user-selected canonical" / "page with redirect".
 */
export const SITE_ORIGIN = "https://www.wesuplus.com";

/** Absolute canonical URL for a site path (query/hash stripped, no trailing slash except root). */
export function canonicalUrl(path: string): string {
  const clean = (path || "/").split(/[?#]/)[0] || "/";
  const withSlash = clean.startsWith("/") ? clean : `/${clean}`;
  const trimmed = withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : withSlash;
  return `${SITE_ORIGIN}${trimmed}`;
}

export function canonicalLink(path: string) {
  return { rel: "canonical", href: canonicalUrl(path) } as const;
}

/** Private / account / transactional pages: never index, never follow into them. */
export const NOINDEX_META = { name: "robots", content: "noindex, nofollow" } as const;
/** Crawlable utility pages (search results): do not index, but follow result links. */
export const NOINDEX_FOLLOW_META = { name: "robots", content: "noindex, follow" } as const;

/**
 * Public, indexable, non-redirecting paths for the sitemap.
 * Deliberately excluded:
 *  - /songs (bare path client-redirects to /browse) and /recently-added
 *    (client-redirects to /new-music): sitemap URLs that redirect are a
 *    Search Console "page with redirect" error.
 *  - /become-artist, /apply-label, /collabs and every account page: behind
 *    RoleGate, so a crawler only sees a loading/sign-in wall (thin duplicate).
 *  - /search: query-driven duplicate surface (noindex, follow).
 */
export const SITEMAP_PATHS = [
  "/",
  "/browse",
  "/albums",
  "/artists",
  "/labels",
  "/playlists",
  "/new-music",
  "/hot-tracks",
  "/must-have",
  "/mood",
  "/get-app",
  "/podcast",
  "/contact",
  "/terms",
  "/terms-listener",
  "/terms-artist",
  "/privacy",
] as const;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Sitemap XML for the given paths (deduped, canonicalised to SITE_ORIGIN). */
export function buildSitemapXml(paths: readonly string[] = SITEMAP_PATHS): string {
  const urls = [...new Set(paths.map((p) => canonicalUrl(p)))];
  const body = urls.map((u) => `  <url><loc>${escapeXml(u)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function sitemapResponse(paths: readonly string[] = SITEMAP_PATHS): Response {
  return new Response(buildSitemapXml(paths), {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
