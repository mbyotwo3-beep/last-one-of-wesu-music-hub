import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { importWithRetry } from "@/lib/lazy-retry";

const noSleep = async () => {};

describe("lazy chunk imports on a weak link", () => {
  it("recovers when the first chunk fetch dies and the retry lands", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module"))
      .mockResolvedValueOnce({ ok: true });
    await expect(importWithRetry(load, 3, 1, noSleep)).resolves.toEqual({ ok: true });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("still rejects after exhausting retries so recovery can reload once", async () => {
    const err = new TypeError("Failed to fetch dynamically imported module: /assets/x.js");
    const load = vi.fn().mockRejectedValue(err);
    await expect(importWithRetry(load, 3, 1, noSleep)).rejects.toBe(err);
    expect(load).toHaveBeenCalledTimes(3);
  });
});

describe("root boundary healing pins", () => {
  const root = readFileSync("src/routes/__root.tsx", "utf8");

  it("root ErrorComponent heals transient classes instead of static fault", () => {
    expect(root).toContain("useErrorRecovery(error)");
    expect(root).toContain("recoveryHealingLine(recovery)");
  });

  it("gated lazy chunks sit behind a local boundary, never the root screen", () => {
    expect(root).toContain("LazyChunkBoundary");
    expect(root).toContain("importWithRetry(() => import(\"../components/mobile/NowPlayingSheet\"))");
  });
});
