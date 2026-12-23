/**
 * Cover/hero image variants (PageSpeed fix, 23 Dec 2026).
 *
 * Live audit: home shipped ~73 MB of original covers (a 7 MB .bmp twice,
 * multi-MB png/jpg), Cache TTL None. Originals stay in R2 untouched; every
 * upload now also writes small WebP variants beside the original, and the
 * signer falls back to the original when a variant does not exist yet
 * (pre-variant catalogue), so nothing 404s before the backfill runs.
 *
 * Variant key convention: `<stored path>.w<width>.webp`
 * e.g. `user/123-cover.bmp.w400.webp`.
 */
export const COVER_VARIANT_WIDTHS = [400, 800] as const;
export const HERO_VARIANT_WIDTHS = [800, 1600] as const;
export const ALL_VARIANT_WIDTHS = [400, 800, 1600] as const;

const VARIANT_RE = /\.w(400|800|1600)\.webp$/i;

export function variantPath(path: string, width: number): string {
  if (VARIANT_RE.test(path)) return path;
  return `${path}.w${width}.webp`;
}

export function isVariantPath(path: string): boolean {
  return VARIANT_RE.test(path);
}

/** Strip the variant suffix, returning the original stored path. */
export function originalPath(path: string): string {
  return path.replace(VARIANT_RE, "");
}

export function variantWidthsForBucket(bucket: string): readonly number[] {
  return bucket === "hero-images" ? HERO_VARIANT_WIDTHS : COVER_VARIANT_WIDTHS;
}
