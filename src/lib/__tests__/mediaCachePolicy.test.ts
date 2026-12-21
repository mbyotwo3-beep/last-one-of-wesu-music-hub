/**
 * Streaming media cache policy (media-cache-policy.ts).
 *
 * The load-bearing property: a preview can never become a cached full song.
 * Preview URLs point at the complete file (client-capped), so keys, head
 * caps and entitlement freshness are what stand between "cache previews"
 * and a paywall bypass.
 */
import { describe, expect, it } from "vitest";
import {
  FULL_CACHE_BUDGET_BYTES,
  FULL_CACHE_MAX_ITEM_BYTES,
  FULL_ENTITLEMENT_MAX_AGE_MS,
  PREVIEW_CACHE_BUDGET_BYTES,
  PREVIEW_HEAD_BYTES,
  budgetForKind,
  connectionTier,
  isRegistrationFresh,
  mayServeCachedAudio,
  mediaCacheKey,
  normalizeCoverCacheKey,
  planEviction,
  planRangeServe,
  previewHeadLength,
  shouldPrefetchNextTrackBytes,
  shouldRevalidateCover,
  shouldStoreAudioResponse,
  shouldWarmSpeculatively,
} from "@/lib/media-cache-policy";

const NOW = 1_800_000_000_000;

describe("cache keys are entitlement-scoped, never URL-derived", () => {
  it("keys a bought song by user + track", () => {
    expect(mediaCacheKey({ kind: "full", trackId: "t1", userId: "u1" })).toBe("full/u1/t1");
    expect(mediaCacheKey({ kind: "full", trackId: "t1", userId: "u2" })).not.toBe(
      mediaCacheKey({ kind: "full", trackId: "t1", userId: "u1" }),
    );
  });

  it("refuses to cache a full song with no user (no entitlement to key on)", () => {
    expect(mediaCacheKey({ kind: "full", trackId: "t1", userId: null })).toBeNull();
    expect(mediaCacheKey({ kind: "full", trackId: "t1", userId: "  " })).toBeNull();
  });

  it("preview and free keys can never collide with a full key for the same track", () => {
    const preview = mediaCacheKey({ kind: "preview", trackId: "t1", userId: "u1" });
    const free = mediaCacheKey({ kind: "free", trackId: "t1", userId: null });
    const full = mediaCacheKey({ kind: "full", trackId: "t1", userId: "u1" });
    expect(new Set([preview, free, full]).size).toBe(3);
  });

  it("escapes ids so a crafted id cannot forge another user's key", () => {
    const forged = mediaCacheKey({ kind: "full", trackId: "t1", userId: "u1/t2" });
    expect(forged).toBe("full/u1%2Ft2/t1");
    expect(forged).not.toBe(mediaCacheKey({ kind: "full", trackId: "t2", userId: "u1" }));
  });

  it("rejects empty track ids", () => {
    expect(mediaCacheKey({ kind: "preview", trackId: "", userId: null })).toBeNull();
  });
});

describe("cover key normalisation strips signatures only", () => {
  it("same cover, fresh signature → same key", () => {
    const a = normalizeCoverCacheKey(
      "https://cdn.example/album-art/u1/cover.jpg?X-Amz-Signature=aaa&X-Amz-Expires=3600",
    );
    const b = normalizeCoverCacheKey(
      "https://cdn.example/album-art/u1/cover.jpg?X-Amz-Signature=bbb&X-Amz-Expires=3600",
    );
    expect(a).toBe(b);
    expect(a).toBe("https://cdn.example/album-art/u1/cover.jpg");
  });

  it("keeps transform parameters (different bytes, different key)", () => {
    expect(normalizeCoverCacheKey("https://cdn.example/c.jpg?width=200&token=x")).toBe(
      "https://cdn.example/c.jpg?width=200",
    );
    expect(normalizeCoverCacheKey("https://cdn.example/c.jpg?width=800")).not.toBe(
      normalizeCoverCacheKey("https://cdn.example/c.jpg?width=200"),
    );
  });

  it("passes through garbage unchanged", () => {
    expect(normalizeCoverCacheKey("not a url")).toBe("not a url");
  });
});

describe("connection gating: data saver / 2G disables prefetch", () => {
  it("classifies tiers", () => {
    expect(connectionTier({ saveData: true, effectiveType: "4g" })).toBe("constrained");
    expect(connectionTier({ effectiveType: "2g" })).toBe("constrained");
    expect(connectionTier({ effectiveType: "slow-2g" })).toBe("constrained");
    expect(connectionTier({ effectiveType: "3g" })).toBe("ok");
    expect(connectionTier({ effectiveType: "4g" })).toBe("good");
    expect(connectionTier(null)).toBe("unknown");
    expect(connectionTier({})).toBe("unknown");
  });

  it("next-track BYTES only on a good connection", () => {
    expect(shouldPrefetchNextTrackBytes({ effectiveType: "4g" })).toBe(true);
    expect(shouldPrefetchNextTrackBytes({ effectiveType: "4g", saveData: true })).toBe(false);
    expect(shouldPrefetchNextTrackBytes({ effectiveType: "3g" })).toBe(false);
    expect(shouldPrefetchNextTrackBytes({ effectiveType: "2g" })).toBe(false);
    // Unknown (Safari) cannot be proven good; do not spend metered data.
    expect(shouldPrefetchNextTrackBytes(null)).toBe(false);
  });

  it("speculative URL warming stops only when constrained", () => {
    expect(shouldWarmSpeculatively({ effectiveType: "3g" })).toBe(true);
    expect(shouldWarmSpeculatively(null)).toBe(true);
    expect(shouldWarmSpeculatively({ saveData: true })).toBe(false);
    expect(shouldWarmSpeculatively({ effectiveType: "2g" })).toBe(false);
  });
});

describe("what may be stored", () => {
  it("full/free: complete 200 only — a 206 slice is never stored", () => {
    expect(shouldStoreAudioResponse({ kind: "full", status: 200, contentLength: 3_000_000 })).toBe(true);
    expect(shouldStoreAudioResponse({ kind: "full", status: 206, contentLength: 1000 })).toBe(false);
    expect(shouldStoreAudioResponse({ kind: "free", status: 206, contentLength: 1000 })).toBe(false);
    expect(shouldStoreAudioResponse({ kind: "full", status: 0, contentLength: null })).toBe(false);
    expect(shouldStoreAudioResponse({ kind: "full", status: 403, contentLength: null })).toBe(false);
  });

  it("oversized songs stream but are not retained", () => {
    expect(
      shouldStoreAudioResponse({
        kind: "full",
        status: 200,
        contentLength: FULL_CACHE_MAX_ITEM_BYTES + 1,
      }),
    ).toBe(false);
  });

  it("preview retention is head-capped no matter how big the file is", () => {
    expect(previewHeadLength(8_000_000)).toBe(PREVIEW_HEAD_BYTES);
    expect(previewHeadLength(100_000)).toBe(100_000);
    expect(previewHeadLength(0)).toBe(0);
    expect(previewHeadLength(Number.NaN)).toBe(0);
  });
});

describe("entitlement freshness gates serving bought songs", () => {
  const base = { registeredAt: NOW, entitlementCheckedAt: NOW, now: NOW };

  it("serves a bought song on a fresh check", () => {
    expect(mayServeCachedAudio({ kind: "full", ...base })).toBe(true);
  });

  it("refuses a bought song when the entitlement check is stale or absent", () => {
    expect(
      mayServeCachedAudio({
        kind: "full",
        registeredAt: NOW,
        entitlementCheckedAt: NOW - FULL_ENTITLEMENT_MAX_AGE_MS - 1,
        now: NOW,
      }),
    ).toBe(false);
    expect(mayServeCachedAudio({ kind: "full", ...base, entitlementCheckedAt: null })).toBe(false);
  });

  it("preview heads and free songs need only a fresh registration", () => {
    expect(mayServeCachedAudio({ kind: "preview", ...base, entitlementCheckedAt: null })).toBe(true);
    expect(mayServeCachedAudio({ kind: "free", ...base, entitlementCheckedAt: null })).toBe(true);
  });

  it("a stale registration authorises nothing (signature would have expired)", () => {
    expect(isRegistrationFresh(NOW - 66 * 60 * 1000, NOW)).toBe(false);
    expect(
      mayServeCachedAudio({ kind: "preview", registeredAt: NOW - 66 * 60 * 1000, entitlementCheckedAt: NOW, now: NOW }),
    ).toBe(false);
  });
});

describe("range serving from stored bytes", () => {
  it("no range → whole body, 200", () => {
    expect(planRangeServe(null, 1000)).toEqual({ status: 200, start: 0, end: 999, total: 1000 });
  });

  it("open-ended and bounded ranges → 206 slices", () => {
    expect(planRangeServe("bytes=0-", 1000)).toEqual({ status: 206, start: 0, end: 999, total: 1000 });
    expect(planRangeServe("bytes=100-199", 1000)).toEqual({ status: 206, start: 100, end: 199, total: 1000 });
    expect(planRangeServe("bytes=900-5000", 1000).end).toBe(999);
  });

  it("suffix range → last N bytes", () => {
    expect(planRangeServe("bytes=-100", 1000)).toEqual({ status: 206, start: 900, end: 999, total: 1000 });
    expect(planRangeServe("bytes=-5000", 1000).start).toBe(0);
  });

  it("range beyond the stored body → 416 (preview head cannot serve the rest)", () => {
    expect(planRangeServe(`bytes=${PREVIEW_HEAD_BYTES}-`, PREVIEW_HEAD_BYTES).status).toBe(416);
  });

  it("garbage / multi-range → whole body (always legal)", () => {
    expect(planRangeServe("bytes=0-99,200-299", 1000).status).toBe(200);
    expect(planRangeServe("nonsense", 1000).status).toBe(200);
  });
});

describe("LRU eviction within separate budgets", () => {
  const entries = [
    { key: "a", bytes: 100, lastUsedAt: 1 },
    { key: "b", bytes: 100, lastUsedAt: 2 },
    { key: "c", bytes: 100, lastUsedAt: 3 },
  ];

  it("evicts least-recently-used first until within budget", () => {
    expect(planEviction(entries, 200)).toEqual(["a"]);
    expect(planEviction(entries, 100)).toEqual(["a", "b"]);
    expect(planEviction(entries, 300)).toEqual([]);
  });

  it("never evicts the just-written entry by its own insert", () => {
    expect(planEviction(entries, 100, "a")).toEqual(["b", "c"]);
  });

  it("preview and full budgets are separate", () => {
    expect(budgetForKind("preview")).toBe(PREVIEW_CACHE_BUDGET_BYTES);
    expect(budgetForKind("full")).toBe(FULL_CACHE_BUDGET_BYTES);
    expect(budgetForKind("free")).toBe(FULL_CACHE_BUDGET_BYTES);
  });
});

describe("cover stale-while-revalidate gating", () => {
  it("revalidates only stale covers, never on a constrained link", () => {
    const stale = NOW - 25 * 60 * 60 * 1000;
    expect(shouldRevalidateCover({ cachedAt: stale, now: NOW, connection: { effectiveType: "4g" } })).toBe(true);
    expect(shouldRevalidateCover({ cachedAt: stale, now: NOW, connection: { saveData: true } })).toBe(false);
    expect(shouldRevalidateCover({ cachedAt: stale, now: NOW, connection: { effectiveType: "2g" } })).toBe(false);
    expect(shouldRevalidateCover({ cachedAt: NOW, now: NOW, connection: { effectiveType: "4g" } })).toBe(false);
    // Unknown age (opaque): do not re-download artwork on every view.
    expect(shouldRevalidateCover({ cachedAt: null, now: NOW, connection: { effectiveType: "4g" } })).toBe(false);
  });
});
