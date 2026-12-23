import { describe, expect, it, vi } from "vitest";
import { createSwrCache } from "../swr-cache";

describe("createSwrCache", () => {
  it("cold load awaits loader and caches fresh", async () => {
    const cache = createSwrCache<number>(60_000, 600_000);
    const loader = vi.fn(async () => 42);
    expect(await cache.get(loader)).toBe(42);
    expect(await cache.get(loader)).toBe(42);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("concurrent cold loads share one in-flight promise", async () => {
    const cache = createSwrCache<number>(60_000, 600_000);
    let calls = 0;
    const loader = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return calls;
    };
    const [a, b, c] = await Promise.all([cache.get(loader), cache.get(loader), cache.get(loader)]);
    expect([a, b, c]).toEqual([1, 1, 1]);
    expect(calls).toBe(1);
  });

  it("stale entry serves instantly and refreshes in background", async () => {
    vi.useFakeTimers();
    try {
      const cache = createSwrCache<number>(1_000, 60_000);
      let value = 1;
      const loader = vi.fn(async () => value);
      expect(await cache.get(loader)).toBe(1);
      vi.setSystemTime(Date.now() + 2_000); // stale, not expired
      value = 2;
      // Returns stale synchronously-resolved value, refresh behind it.
      expect(await cache.get(loader)).toBe(1);
      await vi.waitFor(() => expect(cache.peek()?.data).toBe(2));
      expect(await cache.get(loader)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("expired entry awaits a fresh load; failed background refresh keeps stale", async () => {
    vi.useFakeTimers();
    try {
      const cache = createSwrCache<number>(1_000, 5_000);
      expect(await cache.get(async () => 1)).toBe(1);
      vi.setSystemTime(Date.now() + 2_000);
      expect(
        await cache.get(async () => {
          throw new Error("supabase down");
        }),
      ).toBe(1);
      vi.setSystemTime(Date.now() + 10_000); // beyond stale window
      expect(await cache.get(async () => 3)).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
