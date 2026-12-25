import { describe, it, expect } from "vitest";
import { pullDistance, shouldRefresh } from "./pull-to-refresh";
describe("pull-to-refresh", () => {
  it("dampens and caps pull", () => { expect(pullDistance(100, 100)).toBe(0); expect(pullDistance(100, 50)).toBe(0); expect(pullDistance(0, 200)).toBe(100); expect(pullDistance(0, 1000)).toBe(120); });
  it("refreshes past threshold only", () => { expect(shouldRefresh(71)).toBe(false); expect(shouldRefresh(72)).toBe(true); });
});
