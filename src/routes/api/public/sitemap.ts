import { createFileRoute } from "@tanstack/react-router";
import { sitemapResponse } from "@/lib/seo";

// Legacy sitemap location (previously the only one, referenced by the old
// robots.txt). Kept serving the identical document so any Search Console
// submission pointing here keeps working; /sitemap.xml is canonical now.
// URLs are always built on the www canonical origin — never APP_URL/site
// config, which could emit apex URLs that 308-redirect.
export const Route = createFileRoute("/api/public/sitemap")({
  server: {
    handlers: {
      GET: async () => sitemapResponse(),
    },
  },
} as any);
