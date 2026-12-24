/**
 * Where the "get the app" call-to-action sends each platform.
 *
 * Android: the live Google Play listing — always the latest release, with
 * store updates. Never the sideload APK.
 * iOS: no App Store release yet, so the honest answer is "coming soon",
 * never a dead link or an APK an iPhone cannot install.
 * Everything else (desktop): show both — Play link + iOS coming soon.
 */
export const PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.wesu.music";

export const IOS_COMING_SOON_LABEL = "App coming soon for iOS";

export type DownloadPlatform = "android" | "ios" | "other";

export function detectDownloadPlatform(
  userAgent: string,
  opts: { maxTouchPoints?: number } = {},
): DownloadPlatform {
  const ua = userAgent || "";
  if (/Android/i.test(ua)) return "android";
  if (/iPad|iPhone|iPod/i.test(ua)) return "ios";
  // iPadOS 13+ reports as Macintosh; touch points give it away.
  if (/Macintosh/i.test(ua) && (opts.maxTouchPoints ?? 0) > 1) return "ios";
  return "other";
}

export type DownloadCta =
  | { kind: "play-store"; href: string; label: string }
  | { kind: "ios-coming-soon"; label: string };

/** CTAs to render for a platform. iOS never gets a store link (yet). */
export function downloadCtas(
  platform: DownloadPlatform,
  androidStoreUrl?: string | null,
): DownloadCta[] {
  const play: DownloadCta = {
    kind: "play-store",
    href: androidStoreUrl?.trim() || PLAY_STORE_URL,
    label: "Get it on Google Play",
  };
  const ios: DownloadCta = { kind: "ios-coming-soon", label: IOS_COMING_SOON_LABEL };
  if (platform === "android") return [play];
  if (platform === "ios") return [ios];
  return [play, ios];
}

/** Current browser platform; "other" during SSR. */
export function currentDownloadPlatform(): DownloadPlatform {
  if (typeof navigator === "undefined") return "other";
  return detectDownloadPlatform(navigator.userAgent, {
    maxTouchPoints: navigator.maxTouchPoints,
  });
}
