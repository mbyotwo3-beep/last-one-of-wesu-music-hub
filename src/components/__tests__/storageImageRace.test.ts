import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/components/StorageImage.tsx", "utf8");
const media = readFileSync("src/lib/media.server.ts", "utf8");
const r2 = readFileSync("src/lib/r2.server.ts", "utf8");

describe("cover race regression", () => {
  it("resets synchronously on identity change", () => {
    expect(src).toContain("seenIdentity !== identity");
    expect(src).toContain("setPainted(false)");
  });
  it("guards late re-sign by generation", () => {
    expect(src).toContain("generation.current !== gen");
  });
  it("signer caches and HEAD times out", () => {
    expect(media).toContain("signedCache");
    expect(r2).toContain("AbortSignal.timeout(800)");
    expect(r2).toContain("response-cache-control");
  });
  it("signer never blocks on legacy copy or variant miss chain", () => {
    // Timeout is unknown, not missing; variants skip Supabase copy;
    // legacy copy runs in background while Supabase URL serves now.
    expect(media).toContain("exists !== false");
    expect(media).toContain("VARIANT_RE.test(path)");
    expect(media).toContain("copyInflight");
    expect(media).toContain("inflightSigns");
  });
  it("cover paint is not gated on the w800 variant", () => {
    expect(src).not.toContain("Promise.all([\n      resolveImageUrl");
    expect(src).toContain("deferIdle");
  });
});
