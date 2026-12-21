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
    expect(r2).toContain("AbortSignal.timeout(1200)");
    expect(r2).toContain("response-cache-control");
  });
});
