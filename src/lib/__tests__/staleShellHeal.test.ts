/**
 * The stale-shell heal, checked against the reported crash: in the mobile
 * app, back / play / preview sometimes landed on "This page didn't load"
 * even after the lazy-chunk retry fix shipped.
 *
 * Mechanism (verified live 27 Dec 2026): the worker races a cached shell
 * against a 700ms network budget; Zambian TTFB routinely exceeds that, so
 * after a deploy the app paints the PREVIOUS build. Its hashed chunks no
 * longer exist live (a dead hash returns 404 HTML), so the first lazy chunk
 * not already on the device dies — and a plain location.reload() raced the
 * same stale shell again, re-serving the fault.
 *
 * The cure has three parts, all pinned here against the real shipped files:
 * fresh navigations never race, a dead chunk purges the shell + notifies
 * the page, and every heal path navigates fresh instead of reloading.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { freshReloadUrl } from "../offline-shell";

const sw = readFileSync("public/sw.js", "utf8");
const offlineShell = readFileSync("src/lib/offline-shell.ts", "utf8");
const routeError = readFileSync("src/components/RouteError.tsx", "utf8");
const root = readFileSync("src/routes/__root.tsx", "utf8");

describe("freshReloadUrl", () => {
  it("marks the navigation fresh and preserves route + params", () => {
    const out = new URL(freshReloadUrl("https://www.wesuplus.com/browse?tab=new", 123));
    expect(out.pathname).toBe("/browse");
    expect(out.searchParams.get("tab")).toBe("new");
    expect(out.searchParams.get("wesu-fresh")).toBe("123");
  });

  it("replaces a previous marker instead of stacking", () => {
    const out = new URL(freshReloadUrl("https://www.wesuplus.com/?wesu-fresh=1", 2));
    expect(out.searchParams.getAll("wesu-fresh")).toEqual(["2"]);
  });
});

describe("worker: fresh navigations never race the stale shell", () => {
  it("skips the race when wesu-fresh is present", () => {
    expect(sw).toContain('url.searchParams.has("wesu-fresh")');
    expect(sw).toContain("!fresh && cached && shellRaceEligible");
  });

  it("caches the fresh document under the clean URL", () => {
    expect(sw).toContain('cleanUrl.searchParams.delete("wesu-fresh")');
    expect(sw).toContain("putShell(shellRequest");
  });
});

describe("worker: a dead chunk purges the shell and notifies the page", () => {
  it("treats a non-200 hashed JS/CSS as stale-shell proof", () => {
    expect(sw).toContain("caches.delete(SHELL_CACHE)");
    expect(sw).toContain('postMessage({ type: "wesu:stale-shell" })');
    expect(sw).toContain('statusText: "Stale shell"');
  });

  it("bumps the worker version so stuck phones purge v9 caches", () => {
    expect(sw).toContain('const VERSION = "v10"');
  });
});

describe("page: every heal navigates fresh, never plain reload", () => {
  it("error recovery reloads fresh", () => {
    expect(routeError).toContain("reloadFresh()");
    expect(routeError).not.toContain("window.location.reload()");
  });

  it("stale-bundle check and Try again reload fresh", () => {
    expect(root).toContain("reloadFresh()");
    expect(root).not.toContain("window.location.reload()");
  });

  it("listens for the worker stale notice with a loop guard", () => {
    expect(offlineShell).toContain('"wesu:stale-shell"');
    expect(offlineShell).toContain("wesu:stale-shell-reload-at");
    expect(offlineShell).toContain("reg.update()");
  });

  it("hasShellCopy scans versioned shell caches, no hardcoded version", () => {
    expect(offlineShell).toContain('name.startsWith("wesu-shell-")');
    expect(offlineShell).not.toContain("wesu-shell-v6");
  });
});
