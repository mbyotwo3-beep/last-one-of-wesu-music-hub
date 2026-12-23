import { useEffect, useState } from "react";

import {
  checkoutCachedArtworkGradient,
  extractDominantColor,
  gradientFromColor,
  gradientFromHue,
  hashHue,
  storeArtworkGradient,
} from "@/lib/artwork-color";
import { peekImageUrl, resolveImageUrl, type ImageBucket } from "@/lib/storage-url";
import { variantPath } from "@/lib/image-variants";

/**
 * The gradient behind a cover: the real one when the artwork can be sampled,
 * a stable hashed tint until then and after any canvas failure.
 *
 * WHY THE FIRST PAINT IS THE HASH AND NOT BLANK
 *
 * Sampling resolves after mount (Image decode + canvas read). A blank wait
 * would paint every shelf in neutral grey and then jump to colour a moment
 * later — the flash this work exists to remove. The hash is instant, sided
 * with the server, and only ever REFINED, never reversed to grey.
 */
export function useArtworkGradient(
  bucket: ImageBucket,
  path?: string | null,
  opts: { sample?: boolean } = {},
): { css: string } {
  const fallbackKey = `${bucket}:${path ?? ""}`;
  const [css, setCss] = useState<string>(() => gradientFromHue(hashHue(fallbackKey)));
  const [seenKey, setSeenKey] = useState(fallbackKey);
  if (seenKey !== fallbackKey) {
    setSeenKey(fallbackKey);
    setCss(gradientFromHue(hashHue(fallbackKey)));
  }

  useEffect(() => {
    // PageSpeed 23 Dec: sampling every shelf cover fetched each cover a
    // SECOND time (CORS Image vs no-cors <img> = separate cache entries),
    // eagerly, defeating lazy loading — the duplicated 7MB BMP. Shelf
    // covers keep the instant hash gradient; only large surfaces
    // (Now Playing) opt into sampling, of the w400 variant, at idle.
    if (!path || !opts.sample) return;
    let cancelled = false;
    let idleId: number | undefined;
    const start = () => { void (async () => {
      const vpath = /^(https?:|data:|blob:)/i.test(path) ? path : variantPath(path, 400);
      const url = peekImageUrl(bucket, vpath) ?? (await resolveImageUrl(bucket, vpath));
      if (cancelled || !url) return;

      // A previous mount may already have sampled this artwork.
      const cached = checkoutCachedArtworkGradient(url);
      if (cached) {
        setCss(cached);
        return;
      }

      const dominant = await extractDominantColor(url);
      if (!dominant || cancelled) return;
      setCss(storeArtworkGradient(url, gradientFromColor(dominant)));
    })(); };
    const ric = (window as any).requestIdleCallback as ((cb: () => void, o?: any) => number) | undefined;
    if (typeof ric === "function") idleId = ric(start, { timeout: 3000 });
    else idleId = window.setTimeout(start, 600);
    return () => {
      cancelled = true;
      if (idleId !== undefined) {
        const cic = (window as any).cancelIdleCallback as ((id: number) => void) | undefined;
        if (typeof cic === "function") cic(idleId); else window.clearTimeout(idleId);
      }
    };
  }, [bucket, path, opts.sample]);

  return { css };
}

export { gradientFromHue, hashHue };