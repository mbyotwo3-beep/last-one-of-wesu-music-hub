/**
 * Adaptive audio preload: a paused/restored track must not download the
 * whole song on mobile data; pressing play buffers fully.
 */
import { describe, it, expect } from "vitest";
import { preloadModeFor, isMeteredSlowConnection } from "../audio";

describe("preloadModeFor", () => {
  it("buffers fully while playing, whatever the connection", () => {
    expect(preloadModeFor(true, null)).toBe("auto");
    expect(preloadModeFor(true, { saveData: true, effectiveType: "2g" })).toBe("auto");
  });

  it("paused restore fetches metadata only on a normal connection", () => {
    expect(preloadModeFor(false, null)).toBe("metadata");
    expect(preloadModeFor(false, undefined)).toBe("metadata");
    expect(preloadModeFor(false, { effectiveType: "4g" })).toBe("metadata");
    expect(preloadModeFor(false, { effectiveType: "3g" })).toBe("metadata");
  });

  it("paused restore fetches nothing on Data Saver or 2G", () => {
    expect(preloadModeFor(false, { saveData: true })).toBe("none");
    expect(preloadModeFor(false, { effectiveType: "2g" })).toBe("none");
    expect(preloadModeFor(false, { effectiveType: "slow-2g" })).toBe("none");
  });
});

describe("isMeteredSlowConnection", () => {
  it("matches the no-speculative-download rule", () => {
    expect(isMeteredSlowConnection({ saveData: true })).toBe(true);
    expect(isMeteredSlowConnection({ effectiveType: "2g" })).toBe(true);
    expect(isMeteredSlowConnection({ effectiveType: "3g" })).toBe(false);
    expect(isMeteredSlowConnection(null)).toBe(false);
  });
});
