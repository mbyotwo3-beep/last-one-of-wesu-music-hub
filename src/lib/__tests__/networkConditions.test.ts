import { describe, expect, it } from "vitest";
import {
  effectiveImageLoading,
  isConstrainedConnection,
  shouldAutoRotateHero,
} from "@/lib/network-conditions";

describe("isConstrainedConnection", () => {
  it("is false when the platform exposes nothing (iOS Safari)", () => {
    expect(isConstrainedConnection(null)).toBe(false);
    expect(isConstrainedConnection(undefined)).toBe(false);
    expect(isConstrainedConnection({})).toBe(false);
  });
  it("honours saveData regardless of speed", () => {
    expect(isConstrainedConnection({ saveData: true, effectiveType: "4g" })).toBe(true);
  });
  it("treats slow-2g/2g as constrained, 3g/4g as not", () => {
    expect(isConstrainedConnection({ effectiveType: "slow-2g" })).toBe(true);
    expect(isConstrainedConnection({ effectiveType: "2g" })).toBe(true);
    expect(isConstrainedConnection({ effectiveType: "3g" })).toBe(false);
    expect(isConstrainedConnection({ effectiveType: "4g" })).toBe(false);
  });
});

describe("effectiveImageLoading", () => {
  it("downgrades eager to lazy only on a constrained link", () => {
    expect(effectiveImageLoading("eager", { saveData: true })).toBe("lazy");
    expect(effectiveImageLoading("eager", { effectiveType: "4g" })).toBe("eager");
    expect(effectiveImageLoading("eager", null)).toBe("eager");
    expect(effectiveImageLoading("lazy", null)).toBe("lazy");
  });
});

describe("shouldAutoRotateHero", () => {
  const base = { slideCount: 3, paused: false, prefersReducedMotion: false, connection: null };
  it("rotates normally", () => expect(shouldAutoRotateHero(base)).toBe(true));
  it("stops for reduced motion, data saver, pause, or a single slide", () => {
    expect(shouldAutoRotateHero({ ...base, prefersReducedMotion: true })).toBe(false);
    expect(shouldAutoRotateHero({ ...base, connection: { saveData: true } })).toBe(false);
    expect(shouldAutoRotateHero({ ...base, paused: true })).toBe(false);
    expect(shouldAutoRotateHero({ ...base, slideCount: 1 })).toBe(false);
  });
});
