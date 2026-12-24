import { describe, expect, it } from "vitest";
import {
  PLAY_STORE_URL,
  detectDownloadPlatform,
  downloadCtas,
} from "@/lib/app-download";

describe("app download CTAs", () => {
  it("Android users get the live Play Store link (latest release)", () => {
    expect(detectDownloadPlatform("Mozilla/5.0 (Linux; Android 14; Pixel 8)")).toBe("android");
    expect(downloadCtas("android")).toEqual([
      { kind: "play-store", href: PLAY_STORE_URL, label: "Get it on Google Play" },
    ]);
    expect(PLAY_STORE_URL).toBe(
      "https://play.google.com/store/apps/details?id=com.wesu.music",
    );
  });

  it("iOS users are told the app is coming soon, with no store/APK link", () => {
    expect(detectDownloadPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)")).toBe("ios");
    expect(detectDownloadPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X)", { maxTouchPoints: 5 })).toBe("ios");
    const ctas = downloadCtas("ios");
    expect(ctas).toEqual([{ kind: "ios-coming-soon", label: "App coming soon for iOS" }]);
    expect(JSON.stringify(ctas)).not.toMatch(/play\.google|\.apk/);
  });

  it("desktop sees Play link plus iOS coming soon", () => {
    expect(detectDownloadPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("other");
    expect(downloadCtas("other").map((c) => c.kind)).toEqual([
      "play-store",
      "ios-coming-soon",
    ]);
  });

  it("admin-configured Android URL wins, blank falls back to Play listing", () => {
    expect(downloadCtas("android", " https://example.com/app ")[0]).toMatchObject({
      href: "https://example.com/app",
    });
    expect(downloadCtas("android", "  ")[0]).toMatchObject({ href: PLAY_STORE_URL });
  });
});
