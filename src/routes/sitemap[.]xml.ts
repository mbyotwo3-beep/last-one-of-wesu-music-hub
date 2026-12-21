import { createFileRoute } from "@tanstack/react-router";
import { sitemapResponse } from "@/lib/seo";

// Conventional sitemap location. Search Console and crawlers probe
// /sitemap.xml first; it previously 404'd while the only sitemap lived at
// /api/public/sitemap. Both routes serve the identical document.
export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => sitemapResponse(),
    },
  },
} as any);
