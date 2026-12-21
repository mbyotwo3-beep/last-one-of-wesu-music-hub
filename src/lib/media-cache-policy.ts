/**
 * Streaming media cache policy — the pure decisions, in one tested place.
 *
 * WHY THIS EXISTS
 *
 * CEO direction (2026-12-21): cache listened previews and bought songs so
 * replay is instant and does not re-burn mobile data, fast loading, media
 * must not "miss", and data saver must be respected.
 *
 * THE ENTITLEMENT PROBLEM THAT SHAPES EVERYTHING HERE
 *
 * A Wesu preview URL points at the FULL audio file. The 15-second cap is
 * enforced by the client (see getPreviewAudioUrl in listener.functions.ts);
 * the signed URL itself can fetch every byte for ~5 minutes. So the naive
 * implementation — "service worker caches audio responses" — would persist
 * complete paid songs for anyone who merely previewed them, keyed by a URL
 * whose signature is the only thing that ever said "sample". That is a
 * paywall bypass with extra steps.
 *
 * Therefore:
 *
 *  - The service worker NEVER infers entitlement from a URL. The page, which
 *    just had the server check entitlement, registers each resolved URL with
 *    its kind ("preview" | "full" | "free") and the owning user. An
 *    unregistered audio request is passed straight to the network, where the
 *    signature (and its expiry) governs. Fail closed.
 *  - A preview caches only a capped HEAD segment (PREVIEW_HEAD_BYTES, roughly
 *    the 15s the listener is allowed to hear plus container slack). The rest
 *    of the file is never retained, so the cache cannot be mined for the song.
 *  - A bought ("full") song caches whole, keyed by user + track. It is only
 *    ever populated from a URL the server minted after an entitlement check,
 *    and only served back to a registration for that same user + track whose
 *    entitlement check is still fresh (FULL_ENTITLEMENT_MAX_AGE_MS). Sign-out
 *    purges the user's full entries.
 *  - A free song ("free", price 0, public) caches whole under the track only.
 *  - Signatures are NEVER stripped to derive an audio cache key: the storage
 *    path is identical for preview and full, so a path-keyed cache would serve
 *    preview bytes as a full song and outlive every expiry. Stripping volatile
 *    signature parameters is only safe for public cover art, whose bytes are
 *    not entitlement-gated (normalizeCoverCacheKey).
 *
 * RANGE REQUESTS
 *
 * Media elements fetch with `Range: bytes=…` and origins answer 206. The
 * Cache API refuses to store a 206 (cache.put rejects partial responses), and
 * stitching partials is how caches corrupt. So: only complete 200 responses
 * are stored for full/free; a preview head is stored as a synthetic complete
 * response containing exactly the head bytes. Serving reconstructs 206 slices
 * from the stored bytes (planRangeServe).
 *
 * DATA SAVER
 *
 * Speculative byte downloads (next-track prefetch, cover revalidation) happen
 * only on a good connection. User-initiated playback is never gated: playing
 * a song the listener tapped always fetches, and caching what they actually
 * listened to costs no extra bytes (the service worker tees the stream they
 * already paid for).
 */

import type { ConnectionLike } from "./network-conditions";
import { isConstrainedConnection } from "./network-conditions";

export type MediaKind = "preview" | "full" | "free";

/** Bytes of a preview that may be retained: ~15s at 256kbps + slack. */
export const PREVIEW_HEAD_BYTES = 512 * 1024;
/** Total retained preview heads (LRU). 64 heads ≈ 32MB worst case. */
export const PREVIEW_CACHE_BUDGET_BYTES = 32 * 1024 * 1024;
/** Total retained bought/free songs (LRU). Explicit downloads live in the
 *  encrypted vault and are NOT counted or evicted here. */
export const FULL_CACHE_BUDGET_BYTES = 200 * 1024 * 1024;
/** A single song larger than this is streamed, never retained. */
export const FULL_CACHE_MAX_ITEM_BYTES = 25 * 1024 * 1024;
/** Cover entries retained (count-bounded; opaque sizes are padded). */
export const COVER_CACHE_MAX_ENTRIES = 300;
/** A cover older than this is revalidated in the background (SWR). */
export const COVER_REVALIDATE_AFTER_MS = 24 * 60 * 60 * 1000;
/**
 * How long a server entitlement check may authorise serving a cached full
 * song. The page re-resolves a signed URL at least hourly (audio URL cache
 * TTL), and each resolution is a fresh server entitlement check, so in
 * practice this is re-stamped constantly. The bound exists so a cached song
 * cannot be served forever on the strength of one old check (refund,
 * chargeback, account change on a shared device).
 */
export const FULL_ENTITLEMENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** A registration (page → SW) older than this no longer authorises anything;
 *  signed URLs themselves expire sooner (300s preview / 3600s full). */
export const REGISTRATION_MAX_AGE_MS = 65 * 60 * 1000;

// --- cache keys ------------------------------------------------------------

/**
 * Synthetic cache key for retained audio. Deliberately NOT derived from the
 * signed URL (see header). Returns null when the combination must never be
 * cached — a "full" song with no user has no entitlement to key on.
 */
export function mediaCacheKey(input: {
  kind: MediaKind;
  trackId: string;
  userId: string | null;
}): string | null {
  const track = (input.trackId ?? "").trim();
  if (!track) return null;
  if (input.kind === "preview") return `preview/${encodeURIComponent(track)}`;
  if (input.kind === "free") return `free/${encodeURIComponent(track)}`;
  const user = (input.userId ?? "").trim();
  if (!user) return null;
  return `full/${encodeURIComponent(user)}/${encodeURIComponent(track)}`;
}

/** Volatile query parameters that identify a signature, not the object. */
const SIGNATURE_PARAMS = [
  /^x-amz-/i,
  /^x-goog-/i,
  /^token$/i,
  /^signature$/i,
  /^expires$/i,
  /^awsaccesskeyid$/i,
  /^key-pair-id$/i,
  /^policy$/i,
];

/**
 * Cache key for PUBLIC cover art: same object, fresh signature → same key,
 * so a re-signed cover still hits the cache instead of re-downloading.
 * Audio must never use this (see header). Non-signature parameters (image
 * transforms like ?width=) are kept, sorted for stability.
 */
export function normalizeCoverCacheKey(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const kept = [...url.searchParams.entries()]
      .filter(([name]) => !SIGNATURE_PARAMS.some((re) => re.test(name)))
      .sort(([a], [b]) => a.localeCompare(b));
    const qs = kept.length
      ? `?${kept.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")}`
      : "";
    return `${url.origin}${url.pathname}${qs}`;
  } catch {
    return rawUrl;
  }
}

// --- connection gating -----------------------------------------------------

export type ConnectionTier = "good" | "ok" | "constrained" | "unknown";

/**
 *  - constrained: Data Saver on, or 2G-class. No speculative bytes at all.
 *  - ok: 3G-class. URL warming only; no speculative audio bytes.
 *  - good: 4G-class. Next-track byte prefetch allowed.
 *  - unknown: platform exposes nothing (Safari/iOS). Treated as "ok" for
 *    prefetch: we cannot prove it is good, and the listener may be metered.
 */
export function connectionTier(conn: ConnectionLike | null | undefined): ConnectionTier {
  if (isConstrainedConnection(conn)) return "constrained";
  const type = (conn?.effectiveType ?? "").toLowerCase();
  if (type === "4g") return "good";
  if (type === "3g") return "ok";
  if (!conn || !type) return "unknown";
  return "ok";
}

/** Speculative next-track BYTES: good connection only, never Data Saver/2G/3G. */
export function shouldPrefetchNextTrackBytes(conn: ConnectionLike | null | undefined): boolean {
  return connectionTier(conn) === "good";
}

/** Speculative URL warming (one small API response): off when constrained. */
export function shouldWarmSpeculatively(conn: ConnectionLike | null | undefined): boolean {
  return connectionTier(conn) !== "constrained";
}

/** Background cover revalidation (SWR refresh): off when constrained. */
export function shouldRevalidateCover(input: {
  cachedAt: number | null;
  now: number;
  connection: ConnectionLike | null | undefined;
}): boolean {
  if (connectionTier(input.connection) === "constrained") return false;
  // Unknown age (opaque response stored without a timestamp): treat as fresh
  // rather than re-download artwork on every view.
  if (input.cachedAt == null) return false;
  return input.now - input.cachedAt > COVER_REVALIDATE_AFTER_MS;
}

// --- what may be stored ----------------------------------------------------

/**
 * May this network response be retained?
 *
 *  - full/free: only a complete 200, within the per-item cap. A 206 is a
 *    slice of unknown completeness and cache.put would reject it anyway.
 *  - preview: the retained artifact is a synthetic head response built by the
 *    worker from the first PREVIEW_HEAD_BYTES of a 200 stream; the network
 *    response itself is never stored whole.
 *  - opaque (status 0): never for audio — we cannot verify what we got.
 */
export function shouldStoreAudioResponse(input: {
  kind: MediaKind;
  status: number;
  contentLength: number | null;
}): boolean {
  if (input.status !== 200) return false;
  if (input.kind === "preview") return true; // head-capped by construction
  if (input.contentLength != null && input.contentLength > FULL_CACHE_MAX_ITEM_BYTES) {
    return false;
  }
  return true;
}

/** Bytes to retain from a preview stream of `available` bytes. */
export function previewHeadLength(available: number): number {
  if (!Number.isFinite(available) || available <= 0) return 0;
  return Math.min(Math.floor(available), PREVIEW_HEAD_BYTES);
}

// --- entitlement / registration freshness ----------------------------------

export function isRegistrationFresh(registeredAt: number, now: number): boolean {
  return now - registeredAt >= 0 && now - registeredAt <= REGISTRATION_MAX_AGE_MS;
}

/**
 * May retained bytes be served for this registration?
 * Preview heads and free songs are public samples/objects: a fresh
 * registration is enough. A bought song additionally needs a fresh server
 * entitlement check for that user (the registration carries its timestamp).
 */
export function mayServeCachedAudio(input: {
  kind: MediaKind;
  registeredAt: number;
  entitlementCheckedAt: number | null;
  now: number;
}): boolean {
  if (!isRegistrationFresh(input.registeredAt, input.now)) return false;
  if (input.kind !== "full") return true;
  if (input.entitlementCheckedAt == null) return false;
  const age = input.now - input.entitlementCheckedAt;
  return age >= 0 && age <= FULL_ENTITLEMENT_MAX_AGE_MS;
}

// --- range serving ---------------------------------------------------------

export interface RangePlan {
  /** HTTP status to answer with. */
  status: 200 | 206 | 416;
  /** Inclusive byte range of the stored body to send. */
  start: number;
  end: number;
  /** Total size to advertise in Content-Range (stored body size). */
  total: number;
}

/**
 * Plan how to answer a media request from a stored body of `total` bytes.
 *
 * For a preview head, `total` is the HEAD size, not the song size: the
 * element sees a short file (the sample), which is exactly what it may hear.
 * A range starting beyond the stored bytes is unsatisfiable (416) for a
 * complete body; the caller decides whether to fall back to the network
 * instead (for previews it must NOT silently fetch the rest as "preview" —
 * it passes the original request through, signature-governed).
 */
export function planRangeServe(rangeHeader: string | null, total: number): RangePlan {
  const full: RangePlan = { status: 200, start: 0, end: Math.max(0, total - 1), total };
  if (total <= 0) return { status: 416, start: 0, end: -1, total };
  if (!rangeHeader) return full;
  const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!m) return full; // unparseable / multi-range: whole body is always legal
  const [, startRaw, endRaw] = m;
  if (startRaw === "" && endRaw === "") return full;
  if (startRaw === "") {
    // Suffix range: last N bytes.
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return full;
    const start = Math.max(0, total - suffix);
    return { status: 206, start, end: total - 1, total };
  }
  const start = Number(startRaw);
  if (!Number.isFinite(start) || start >= total) {
    return { status: 416, start, end: total - 1, total };
  }
  const end = endRaw === "" ? total - 1 : Math.min(Number(endRaw), total - 1);
  if (!Number.isFinite(end) || end < start) return full;
  // A range covering everything is answered 206 anyway: media elements
  // expect Content-Range when they asked for a range.
  return { status: 206, start, end, total };
}

// --- LRU eviction ----------------------------------------------------------

export interface CacheEntryMeta {
  key: string;
  bytes: number;
  lastUsedAt: number;
}

/**
 * Which entries to evict so the survivors fit `budgetBytes`, least recently
 * used first. The just-written entry (`protectKey`) is never evicted by its
 * own insert; if it alone exceeds the budget it is kept and everything else
 * goes (the per-item cap makes this theoretical for audio).
 */
export function planEviction(
  entries: CacheEntryMeta[],
  budgetBytes: number,
  protectKey?: string,
): string[] {
  const total = entries.reduce((sum, e) => sum + Math.max(0, e.bytes), 0);
  if (total <= budgetBytes) return [];
  const byLru = [...entries].sort((a, b) => a.lastUsedAt - b.lastUsedAt);
  const evict: string[] = [];
  let remaining = total;
  for (const entry of byLru) {
    if (remaining <= budgetBytes) break;
    if (entry.key === protectKey) continue;
    evict.push(entry.key);
    remaining -= Math.max(0, entry.bytes);
  }
  return evict;
}

/** Budget for a retained-audio kind. Preview and full budgets are separate
 *  so a preview binge can never evict bought songs, or vice versa. */
export function budgetForKind(kind: MediaKind): number {
  return kind === "preview" ? PREVIEW_CACHE_BUDGET_BYTES : FULL_CACHE_BUDGET_BYTES;
}
