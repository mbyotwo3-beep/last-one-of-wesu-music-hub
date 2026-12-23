import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  variantPath,
  isVariantPath,
  originalPath,
  variantWidthsForBucket,
} from "@/lib/image-variants";

describe("image variants", () => {
  it("derives deterministic variant keys beside the original", () => {
    expect(variantPath("u/1-cover.bmp", 400)).toBe("u/1-cover.bmp.w400.webp");
    expect(variantPath("u/1-cover.jpg", 800)).toBe("u/1-cover.jpg.w800.webp");
    expect(variantPath("u/hero.png", 1600)).toBe("u/hero.png.w1600.webp");
  });
  it("never double-suffixes and strips back to the original", () => {
    const v = variantPath("u/1-cover.bmp", 400);
    expect(variantPath(v, 800)).toBe(v);
    expect(isVariantPath(v)).toBe(true);
    expect(isVariantPath("u/1-cover.bmp")).toBe(false);
    expect(originalPath(v)).toBe("u/1-cover.bmp");
  });
  it("hero gets wide variants, covers get thumb variants", () => {
    expect(variantWidthsForBucket("hero-images")).toEqual([800, 1600]);
    expect(variantWidthsForBucket("album-art")).toEqual([400, 800]);
  });
  it("hero LCP is a real img with fetchpriority, not a background div", () => {
    const hero = readFileSync("src/components/HeroCarousel.tsx", "utf8");
    expect(hero).toContain('fetchPriority={isCurrent ? "high" : "low"}');
    expect(hero).toContain('loading={isCurrent ? "eager" : "lazy"}');
    expect(hero).not.toContain("backgroundImage: `url(${signedUrl})`");
  });
  it("no render-blocking Google Fonts chain or unused preconnects", () => {
    const root = readFileSync("src/routes/__root.tsx", "utf8");
    expect(root).not.toContain("fonts.googleapis.com");
    expect(root).not.toContain("fonts.gstatic.com");
    expect(root).not.toContain('rel: "preconnect",\n        href: "https://spoipjjfvhqwnhfrftax.supabase.co"');
    // R2 covers are no-cors <img> loads: preconnect must NOT carry
    // crossorigin or the warmed connection is never reused.
    expect(root).toContain(
      '{ rel: "preconnect", href: "https://231415d20c628abc20c285627e045eb0.r2.cloudflarestorage.com" }',
    );
  });
  it("service worker caches bmp covers too (7MB LUSHINJILO was excluded)", () => {
    const sw = readFileSync("public/sw.js", "utf8");
    expect(sw).toContain("avif|svg|bmp");
  });
});
