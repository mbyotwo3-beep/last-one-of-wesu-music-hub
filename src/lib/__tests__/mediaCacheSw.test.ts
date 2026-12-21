/**
 * The deployed service worker's media cache, checked against the real
 * public/sw.js (same approach as offlineShell.test.ts — a mirror test stayed
 * green while shipped code broke, once; never again).
 *
 * Load-bearing properties:
 *  - audio is intercepted ONLY for page-registered URLs;
 *  - previews retain a capped head, never the whole (paid) file;
 *  - bought songs are keyed user+track and purged on sign-out;
 *  - worker constants match the tested policy module.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FULL_CACHE_BUDGET_BYTES,
  FULL_CACHE_MAX_ITEM_BYTES,
  FULL_ENTITLEMENT_MAX_AGE_MS,
  PREVIEW_CACHE_BUDGET_BYTES,
  PREVIEW_HEAD_BYTES,
  REGISTRATION_MAX_AGE_MS,
} from "@/lib/media-cache-policy";

const sw = readFileSync("public/sw.js", "utf8");

function constValue(name: string): number {
  const m = new RegExp(`const ${name} = ([^;]+);`).exec(sw);
  expect(m, `${name} present in sw.js`).not.toBeNull();
  // Constants are arithmetic literals like `512 * 1024`.
  return Function(`return (${m![1]})`)() as number;
}

describe("worker constants stay in sync with the policy module", () => {
  it("matches every budget/cap/TTL", () => {
    expect(constValue("PREVIEW_HEAD_BYTES")).toBe(PREVIEW_HEAD_BYTES);
    expect(constValue("PREVIEW_CACHE_BUDGET_BYTES")).toBe(PREVIEW_CACHE_BUDGET_BYTES);
    expect(constValue("FULL_CACHE_BUDGET_BYTES")).toBe(FULL_CACHE_BUDGET_BYTES);
    expect(constValue("FULL_CACHE_MAX_ITEM_BYTES")).toBe(FULL_CACHE_MAX_ITEM_BYTES);
    expect(constValue("FULL_ENTITLEMENT_MAX_AGE_MS")).toBe(FULL_ENTITLEMENT_MAX_AGE_MS);
    expect(constValue("REGISTRATION_MAX_AGE_MS")).toBe(REGISTRATION_MAX_AGE_MS);
  });
});

describe("audio interception is registration-gated", () => {
  it("only registered URLs enter the media handler", () => {
    expect(sw).toContain("mediaRegistrations.get(request.url)");
    expect(sw).toMatch(/if \(mediaReg\) \{[\s\S]{0,200}handleMediaRequest/);
  });

  it("the media branch runs before the never-cache early return", () => {
    const fetchStart = sw.indexOf('self.addEventListener("fetch"');
    const mediaAt = sw.indexOf("mediaRegistrations.get(request.url)", fetchStart);
    const neverAt = sw.indexOf("if (shouldNeverCache(url)) return;", fetchStart);
    expect(mediaAt).toBeGreaterThan(fetchStart);
    expect(neverAt).toBeGreaterThan(mediaAt);
  });

  it("refuses a full-song registration with no user", () => {
    expect(sw).toContain('if (data.kind === "full" && !data.userId) return;');
  });

  it("keys bought songs by user + track, previews by track only", () => {
    expect(sw).toContain("`full/${encodeURIComponent(user)}/${encodeURIComponent(track)}`");
    expect(sw).toContain("`preview/${encodeURIComponent(track)}`");
  });

  it("never derives an audio key by stripping a signature", () => {
    // normalizeCoverCacheKey exists for public covers; the media handler
    // must not use it.
    const mediaSection = sw.slice(
      sw.indexOf("async function handleMediaRequest"),
      sw.indexOf("async function purgeMediaUser"),
    );
    expect(mediaSection).not.toContain("normalizeCoverCacheKey");
  });
});

describe("preview retention is head-capped", () => {
  it("reads at most PREVIEW_HEAD_BYTES from the cloned stream", () => {
    expect(sw).toContain("while (received < PREVIEW_HEAD_BYTES)");
    expect(sw).toContain("reader.cancel()");
  });

  it("stores a synthetic complete response, never a 206", () => {
    // cache.put rejects partial responses; the head is stored whole.
    expect(sw).not.toMatch(/cache\.put\([^)]*206/);
    expect(sw).toContain('"x-wesu-media-kind": "preview-head"');
  });

  it("only complete 200 responses are retained for full songs", () => {
    expect(sw).toContain("res.status !== 200");
    expect(sw).toContain("FULL_CACHE_MAX_ITEM_BYTES");
  });

  it("mid-file ranges stream through instead of assembling slices", () => {
    expect(sw).toContain("isSuffixRange");
    expect(sw).toMatch(/Number\(rangeStart\[1\]\) > 0/);
  });
});

describe("entitlement safety in the worker", () => {
  it("serving a bought song requires a fresh entitlement check", () => {
    expect(sw).toContain("mayServeCached(reg, now)");
    expect(sw).toContain("FULL_ENTITLEMENT_MAX_AGE_MS");
  });

  it("sign-out purge deletes the user's full entries and registrations", () => {
    expect(sw).toContain("wesu:media-purge-user");
    expect(sw).toContain("purgeMediaUser");
  });

  it("media cache survives shell version bumps", () => {
    expect(sw).toContain('const MEDIA_CACHE = "wesu-media-v1"');
    expect(sw).toMatch(/KEEP = new Set\(\[[^\]]*MEDIA_CACHE\]/);
  });
});

describe("covers: stale-while-revalidate, data-saver aware", () => {
  it("keys covers with the signature stripped", () => {
    expect(sw).toContain("normalizeCoverCacheKey(request.url)");
  });

  it("revalidates only stale covers and never on Data Saver / 2G", () => {
    expect(sw).toContain("coverNeedsRevalidate(hit)");
    const fn = sw.slice(sw.indexOf("function coverNeedsRevalidate"), sw.indexOf("async function storeCover"));
    expect(fn).toContain("saveData");
    expect(fn).toContain("COVER_REVALIDATE_AFTER_MS");
  });
});
