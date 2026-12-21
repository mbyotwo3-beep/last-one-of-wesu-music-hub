/**
 * Page-side half of the streaming media cache (policy: media-cache-policy.ts,
 * worker: public/sw.js).
 *
 * The service worker cannot tell a preview URL from a bought-song URL — both
 * are signed URLs to the same object — so the page tells it, at resolve time,
 * what the server just authorised:
 *
 *   registerMediaUrl({ url, trackId, kind, userId })
 *
 * kind "preview" → worker retains only a capped head segment.
 * kind "full"    → bought song; retained whole under user + track, served
 *                  back only while the entitlement check is fresh.
 * kind "free"    → price-0 public song; retained whole under the track.
 *
 * Anything not registered is never intercepted: the signed URL and its
 * expiry govern, exactly as before this cache existed.
 *
 * Registration must happen BEFORE the URL is handed to the audio element /
 * native player, and is a no-op where service workers are unavailable
 * (native engine, old WebView) — playback is unchanged there.
 */

import { connectionHints } from "./audio";
import {
  mediaCacheKey,
  shouldPrefetchNextTrackBytes,
  type MediaKind,
} from "./media-cache-policy";

export type { MediaKind };

interface Registration {
  url: string;
  trackId: string;
  kind: MediaKind;
  userId: string | null;
  /** When the server last checked entitlement (URL mint time). Defaults to
   *  now; pass the mint time when reusing a cached signed URL so the
   *  freshness window is honest. */
  entitlementCheckedAt?: number;
}

function postToWorker(message: unknown): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    // controller is null on the very first load before the worker claims the
    // page; registration then simply does not happen and playback streams.
    navigator.serviceWorker.controller?.postMessage(message);
  } catch {
    /* cache is an optimisation; never break playback for it */
  }
}

/**
 * Tell the worker what this resolved URL is authorised as. Call right after
 * the server mints the URL (that mint IS the entitlement check for "full").
 */
export function registerMediaUrl(reg: Registration): void {
  if (!reg.url || !/^https?:\/\//i.test(reg.url)) return;
  if (!mediaCacheKey(reg)) return; // e.g. full with no user: never cache
  postToWorker({
    type: "wesu:media-register",
    url: reg.url,
    trackId: reg.trackId,
    kind: reg.kind,
    userId: reg.userId,
    registeredAt: Date.now(),
    // For "full", the server checked entitlement when minting this URL.
    entitlementCheckedAt: reg.kind === "full" ? (reg.entitlementCheckedAt ?? Date.now()) : null,
  });
}

/**
 * Drop every retained bought song for a user (sign-out, account switch).
 * Preview heads and free songs are public and stay. Also clears the
 * worker's in-memory registrations for that user so a stale page cannot
 * re-authorise serving.
 */
export function purgeUserMediaCache(userId: string | null): void {
  if (!userId) return;
  postToWorker({ type: "wesu:media-purge-user", userId });
}

/** Drop one retained track (e.g. after a refund / takedown is known). */
export function purgeTrackMediaCache(trackId: string, userId: string | null): void {
  postToWorker({ type: "wesu:media-purge-track", trackId, userId });
}

const prefetched = new Set<string>();

/**
 * Fetch the NEXT track's bytes into the cache ahead of the advance, so the
 * skip/auto-advance starts from disk instead of the network.
 *
 * Good connection only (4G-class, no Data Saver): speculative audio bytes on
 * metered 2G/3G would cost the listener real money for a song they may skip.
 * The fetch goes through the worker, which tees the stream into the cache;
 * the page drains and discards its copy chunk-wise (no whole-song buffer).
 * One prefetch per track+kind per session; failures are silent — the advance
 * simply resolves the normal way.
 */
export async function prefetchNextTrackBytes(reg: Registration): Promise<void> {
  if (!shouldPrefetchNextTrackBytes(connectionHints())) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const key = mediaCacheKey(reg);
  if (!key || prefetched.has(key)) return;
  prefetched.add(key);
  registerMediaUrl(reg);
  try {
    const res = await fetch(reg.url, { credentials: "omit" });
    if (!res.ok || !res.body) return;
    const reader = res.body.getReader();
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  } catch {
    prefetched.delete(key);
  }
}

/** Test seam / auth-change reset for the per-session prefetch guard. */
export function resetMediaPrefetchGuard(): void {
  prefetched.clear();
}
