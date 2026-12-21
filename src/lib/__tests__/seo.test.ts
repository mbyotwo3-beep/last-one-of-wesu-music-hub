import { describe, expect, it } from "vitest";
import { buildSitemapXml, canonicalUrl, SITEMAP_PATHS, SITE_ORIGIN } from "../seo";

describe("canonicalUrl", () => {
  it("uses the www canonical host (apex 308-redirects to www)", () => {
    expect(SITE_ORIGIN).toBe("https://www.wesuplus.com");
    expect(canonicalUrl("/")).toBe("https://www.wesuplus.com/");
    expect(canonicalUrl("/browse")).toBe("https://www.wesuplus.com/browse");
  });
  it("strips query/hash and trailing slash so parameterised duplicates fold together", () => {
    expect(canonicalUrl("/browse?genre=afrobeats")).toBe("https://www.wesuplus.com/browse");
    expect(canonicalUrl("/browse/")).toBe("https://www.wesuplus.com/browse");
    expect(canonicalUrl("albums/abc#top")).toBe("https://www.wesuplus.com/albums/abc");
  });
});

describe("sitemap", () => {
  it("contains only absolute www URLs, deduped", () => {
    const xml = buildSitemapXml(["/", "/browse", "/browse/", "/browse?x=1"]);
    expect(xml.match(/<url>/g)).toHaveLength(2);
    expect(xml).toContain("<loc>https://www.wesuplus.com/</loc>");
    expect(xml).not.toContain("https://wesuplus.com/");
  });
  it("excludes redirecting and role-gated paths", () => {
    for (const p of ["/songs", "/recently-added", "/become-artist", "/apply-label", "/search", "/dashboard", "/checkout", "/auth"]) {
      expect(SITEMAP_PATHS).not.toContain(p);
    }
  });
  it("escapes XML metacharacters", () => {
    expect(buildSitemapXml(["/a&b"])).toContain("/a&amp;b");
  });
});
