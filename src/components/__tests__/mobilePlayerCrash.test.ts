/**
 * Mobile player crash sweep (error sweep B).
 *
 * No Android emulator is available on the build VM (no /dev/kvm), so these
 * pins stand in for the device run: they parse the REAL shipped sources,
 * the same way offlineShell.test.ts parses public/sw.js.
 *
 * The headline defect: commit 6d563da ("instant Loading state") added a
 * `usePlayer((s) => s.loadingTrackId)` hook AFTER the `if (!track) return`
 * early return in MiniPlayer and NowPlayingScreen, and after the
 * `if (slides.length === 0) return null` in HeroSlider. MiniPlayer is
 * mounted unconditionally in __root, so the first play after a cold start
 * (track null -> track) changed the hook count mid-life: React throws
 * "Rendered more hooks than during the previous render" and the root
 * error boundary takes the app down. Exiting a song did the same in
 * reverse. A persisted track masked it for returning listeners.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const mini = readFileSync("src/components/mobile/MiniPlayer.tsx", "utf8");
const sheet = readFileSync("src/components/mobile/NowPlayingSheet.tsx", "utf8");
const screen = readFileSync("src/components/mobile/screens/NowPlayingScreen.tsx", "utf8");
const hero = readFileSync("src/components/HeroSlider.tsx", "utf8");
const sw = readFileSync("public/sw.js", "utf8");

describe("hooks never sit behind an early return (first-play / exit crash)", () => {
  it("MiniPlayer reads loadingTrackId before the !track return", () => {
    const hook = mini.indexOf("usePlayer((s) => s.loadingTrackId)");
    const guard = mini.indexOf("\n  if (!track) return null;");
    expect(hook).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(-1);
    expect(hook).toBeLessThan(guard);
  });

  it("NowPlayingScreen reads loadingTrackId before the !track return", () => {
    const hook = screen.indexOf("usePlayer((s) => s.loadingTrackId)");
    const guard = screen.indexOf("\n  if (!track)");
    expect(hook).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(-1);
    expect(hook).toBeLessThan(guard);
  });

  it("HeroSlider reads loading state before the empty-slides return", () => {
    const guard = hero.indexOf("if (slides.length === 0) return null;");
    expect(guard).toBeGreaterThan(-1);
    const after = hero.slice(guard);
    expect(after).not.toMatch(/usePlayer\(/);
    expect(after).not.toMatch(/useState\(|useEffect\(|useRef\(/);
  });
});

describe("HeroSlider cannot index past a shrunken slide list", () => {
  it("clamps the current index into range before reading the slide", () => {
    // Slides arrive async and can shrink (catalogue refresh): a stale
    // currentIndex made slides[currentIndex] undefined and .id threw.
    // The auto-advance timer also computed % 0 = NaN on an empty list.
    expect(hero).toMatch(/currentIndex % slides\.length|Math\.min\(currentIndex/);
    expect(hero).toMatch(/if \(!slides\.length\) return|slides\.length === 0/);
  });
});

describe("Android back closes the Now Playing sheet, not the route", () => {
  it("opening the sheet pushes a history entry back can pop", () => {
    // The native shell's back handler is WebView goBack-or-background.
    // Without a history entry for the sheet, back navigated the route
    // underneath (or backgrounded the app) with the sheet still open.
    expect(sheet).toContain("wesuNowPlaying");
    expect(sheet).toMatch(/history\.pushState/);
    expect(sheet).toMatch(/addEventListener\("popstate"/);
  });

  it("navigating away (checkout/auth from inside the sheet) closes it", () => {
    expect(sheet).toMatch(/useRouterState/);
  });

  it("queue view does not survive closing the sheet", () => {
    expect(sheet).toMatch(/if \(!open\) setShowQueue\(false\)/);
  });
});

describe("time labels never render NaN", () => {
  it.each([
    ["NowPlayingSheet", sheet],
    ["NowPlayingScreen", screen],
  ])("%s formatTime guards non-finite input", (_name, src) => {
    expect(src).toMatch(/Number\.isFinite\(s\)/);
  });
});

describe("service worker media path fails open to the network", () => {
  it("a cache-read failure falls back to fetch instead of rejecting respondWith", () => {
    const start = sw.indexOf("async function handleMediaRequest");
    const body = sw.slice(start, sw.indexOf("async function purgeMediaUser", start));
    // hit.arrayBuffer() on a corrupt entry used to reject the whole
    // respondWith promise: the audio element got a network error for a
    // song the network could have served.
    expect(body).toMatch(/catch \{[^}]*return fetch\(request\)/s);
  });

  it("the registration registry is bounded even when all entries are fresh", () => {
    const start = sw.indexOf("wesu:media-register");
    const body = sw.slice(start, sw.indexOf("wesu:media-purge-user", start));
    expect(body).toMatch(
      /mediaRegistrations\.delete\(mediaRegistrations\.keys\(\)\.next\(\)\.value\)/,
    );
  });
});
