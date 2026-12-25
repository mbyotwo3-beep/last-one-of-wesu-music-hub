import { isR2Configured, r2Exists, r2Put, r2SignedGetUrl, type MediaBucket } from "./r2.server";

/**
 * Single read path for stored media.
 *
 * R2 is the system of record for uploads. Objects that were uploaded to
 * Supabase Storage before the switch are lazily copied into R2 the first time
 * they are requested, so nothing 404s during the transition.
 */
const signedCache = new Map<string, { url: string; at: number; ttl: number }>();
const existsCache = new Map<string, { ok: boolean; at: number }>();
const inflightSigns = new Map<string, Promise<string>>();
const copyInflight = new Set<string>();
const SIGN_TTL_MS = 50 * 60 * 1000;
// Existence is a property of an immutable, timestamped object path: a
// positive answer stays true for the life of the instance, and a missing
// variant only appears when backfill runs — re-checking every 50 minutes
// put an R2 HEAD (plus, before this fix, a Supabase download attempt) in
// front of every cold cover sign. That was the signer bottleneck
// (batch 5–13.5s live, 21 Dec; worse after variants: HEAD variant ->
// download variant from Supabase -> HEAD original, per cover).
const EXISTS_POSITIVE_TTL_MS = 24 * 60 * 60 * 1000;
const EXISTS_NEGATIVE_TTL_MS = 6 * 60 * 60 * 1000;
const VARIANT_RE = /\.w(400|800|1600)\.webp$/i;

export async function signMediaUrl(
  bucket: MediaBucket,
  path: string,
  opts: { expiresIn?: number; download?: string; cacheTtlMs?: number } = {},
): Promise<string> {
  const cacheKey = `${bucket}:${path}:${opts.download ?? ""}:${opts.expiresIn ?? "def"}`;
  const hit = signedCache.get(cacheKey);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.url;
  // Stampede guard: SSR hero signing + client batch + duplicate shelf rows
  // asking for the same cover in the same tick share ONE resolution.
  const pending = inflightSigns.get(cacheKey);
  if (pending) return pending;
  const p = resolveSignedUrl(bucket, path, opts)
    .then((url) => {
      // LRU-ish eviction: clear-all re-colded every cover at once.
      if (signedCache.size > 2000) {
        for (const k of [...signedCache.keys()].slice(0, 500)) signedCache.delete(k);
      }
      // A variant request that fell back to the original must not be
      // cached for days: once backfill creates the variant, signers
      // should pick it up within minutes, not keep serving multi-MB
      // originals for the 6-day signature TTL.
      const isVariantFallback = VARIANT_RE.test(path) && !VARIANT_RE.test(url.split("?")[0]);
      signedCache.set(cacheKey, {
        url,
        at: Date.now(),
        ttl: Math.min(isVariantFallback ? 10 * 60 * 1000 : (opts.cacheTtlMs ?? SIGN_TTL_MS), opts.expiresIn ? Math.max(0, opts.expiresIn * 1000 - 30_000) : Infinity),
      });
      return url;
    })
    .finally(() => inflightSigns.delete(cacheKey));
  inflightSigns.set(cacheKey, p);
  return p;
}

async function resolveSignedUrl(
  bucket: MediaBucket,
  path: string,
  opts: { expiresIn?: number; download?: string; cacheTtlMs?: number },
): Promise<string> {
  if (!isR2Configured()) return signSupabaseUrl(bucket, path, opts);
  const eKey = `${bucket}:${path}`;
  const eHit = existsCache.get(eKey);
  const eTtl = eHit?.ok ? EXISTS_POSITIVE_TTL_MS : EXISTS_NEGATIVE_TTL_MS;
  // null = HEAD timed out / network error: unknown, NOT missing. Signing
  // is local HMAC, so sign optimistically instead of treating a slow HEAD
  // as absence and downloading the whole object from Supabase in-path.
  const exists: boolean | null =
    eHit && Date.now() - eHit.at < eTtl
      ? eHit.ok
      : await r2Exists(bucket, path).then((ok) => {
          if (ok !== null) existsCache.set(eKey, { ok, at: Date.now() });
          return ok;
        });
  if (exists !== false) return r2SignedGetUrl(bucket, path, opts);
  if (VARIANT_RE.test(path)) {
    // Variant not backfilled yet: sign the original immediately. Variants
    // never existed in Supabase, so a copy attempt here is pure latency.
    return signMediaUrl(bucket, path.replace(VARIANT_RE, ""), opts);
  }
  // Legacy object still only in Supabase: serve it from Supabase NOW and
  // copy into R2 in the background. Blocking the sign on download+PUT of
  // the whole file (a full song, for audio) is what made preview signing
  // take seconds; the next request after the copy lands hits R2.
  if (!copyInflight.has(eKey)) {
    copyInflight.add(eKey);
    void copyFromSupabase(bucket, path)
      .then((copied) => {
        if (copied) {
          existsCache.set(eKey, { ok: true, at: Date.now() });
          signedCache.delete(`${bucket}:${path}:`);
        }
      })
      .catch(() => {})
      .finally(() => copyInflight.delete(eKey));
  }
  return signSupabaseUrl(bucket, path, opts);
}

async function signSupabaseUrl(
  bucket: MediaBucket,
  path: string,
  opts: { expiresIn?: number; download?: string },
) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  // Image buckets are public (album-art, artist-images, user-avatars, hero-images, label-images)
  // Audio bucket (song-audio) is private and requires signed URLs
  const publicBuckets = [
    "album-art",
    "artist-images",
    "user-avatars",
    "hero-images",
    "label-images",
  ];

  if (publicBuckets.includes(bucket)) {
    // Use public URL for images to support multiple domains
    const { data } = supabaseAdmin.storage.from(bucket).getPublicUrl(path);
    if (!data?.publicUrl) throw new Error("Unable to get media URL");
    // Add download parameter if needed
    if (opts.download) {
      const url = new URL(data.publicUrl);
      url.searchParams.set("download", opts.download);
      return url.toString();
    }
    return data.publicUrl;
  }

  // Use signed URL for private buckets (song-audio)
  const { data, error } = await supabaseAdmin.storage
    .from(bucket)
    .createSignedUrl(
      path,
      opts.expiresIn ?? 3600,
      opts.download ? { download: opts.download } : undefined,
    );
  if (error || !data?.signedUrl) throw new Error(error?.message ?? "Unable to sign media URL");
  return data.signedUrl;
}

/** Best-effort one-time copy of a legacy Supabase object into R2. */
export async function copyFromSupabase(bucket: MediaBucket, path: string): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.storage.from(bucket).download(path);
    if (error || !data) return false;
    await r2Put(bucket, path, await data.arrayBuffer(), data.type || undefined);
    return true;
  } catch {
    return false;
  }
}

/**
 * Delete a media object from R2 (if configured) and Supabase storage to reclaim space.
 * Safe to call even if the object was already deleted or doesn't exist.
 */
export async function deleteStoredMedia(bucket: MediaBucket, path: string): Promise<void> {
  if (!path || typeof path !== "string") return;
  // Ignore external full URLs
  if (/^https?:\/\//i.test(path)) return;

  // 1. Delete from R2 if configured (original + WebP variants)
  if (isR2Configured()) {
    try {
      const { r2Delete } = await import("./r2.server");
      await r2Delete(bucket, path);
      await Promise.allSettled([400, 800, 1600].map((w) => r2Delete(bucket, `${path}.w${w}.webp`)));
    } catch (err) {
      console.warn(`[Storage Cleanup] Failed to delete ${path} from R2 bucket ${bucket}:`, err);
    }
  }

  // 2. Delete from Supabase Storage
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.storage.from(bucket).remove([path]);
  } catch (err) {
    console.warn(`[Storage Cleanup] Failed to delete ${path} from Supabase bucket ${bucket}:`, err);
  }
}

/** What actually happened to one stored file. */
export interface MediaDeleteReport {
  path: string;
  bucket: string;
  r2: "deleted" | "failed" | "not-configured";
  supabase: "deleted" | "failed" | "skipped";
  ok: boolean;
}

/**
 * Deleting a song or album must take its photo and audio with it, and the
 * moderator has to be able to SEE that it did.
 *
 * The old path swallowed every failure inside a bare `catch { }`, so an admin
 * clicked Delete, saw "deleted successfully", and the artwork was still being
 * served from object storage. This reports per file instead of pretending.
 */
export async function deleteMediaWithReport(
  bucket: MediaBucket,
  path: string | null | undefined,
): Promise<MediaDeleteReport | null> {
  if (!path || typeof path !== "string") return null;
  // External URL: nothing of ours to remove.
  if (/^https?:\/\//i.test(path)) return null;

  const report: MediaDeleteReport = {
    path,
    bucket,
    r2: "not-configured",
    supabase: "skipped",
    ok: true,
  };

  if (isR2Configured()) {
    try {
      const { r2Delete } = await import("./r2.server");
      await r2Delete(bucket, path);
      report.r2 = "deleted";
    } catch {
      report.r2 = "failed";
      report.ok = false;
    }
  }

  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.storage.from(bucket).remove([path]);
    if (error) throw error;
    report.supabase = "deleted";
  } catch {
    report.supabase = "failed";
    report.ok = false;
  }

  if (!report.ok) {
    console.warn(
      `[Storage Cleanup] ${path} in ${bucket}: r2=${report.r2} supabase=${report.supabase}`,
    );
  }
  return report;
}
