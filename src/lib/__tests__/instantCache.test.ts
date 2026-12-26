/**
 * Apple Music pattern (26 Dec 2026): repeat opens paint from the phone,
 * network refreshes behind. Pins the safety boundaries: only allowlisted
 * listener routes race, auth/checkout/admin never do, snapshots are
 * placeholder (revalidating) not initialData, preload is intent-only.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sw = readFileSync("public/sw.js", "utf8");
const offlineList = readFileSync("src/hooks/use-offline-list.ts", "utf8");
const router = readFileSync("src/router.tsx", "utf8");
const vercel = JSON.parse(readFileSync("vercel.json", "utf8"));

describe("instant shell race", () => {
  it("allowlist excludes auth, checkout, admin, account routes", () => {
    const block = sw.slice(sw.indexOf("SHELL_RACE_PATHS"), sw.indexOf("SHELL_RACE_MAX_AGE_MS"));
    for (const p of ["/auth", "/checkout", "/admin", "/superadmin", "/profile", "/dashboard"]) {
      expect(block).not.toContain(`"${p}"`);
    }
    expect(block).toContain('"/library"');
    expect(block).toContain('"/browse"');
  });
  it("shell older than a day never wins; constrained links race sooner", () => {
    expect(sw).toContain("SHELL_RACE_MAX_AGE_MS = 24 * 60 * 60 * 1000");
    expect(sw).toContain("constrained ? 250 : 700");
    expect(sw).toContain("x-wesu-shell-at");
  });
  it("background network still updates the shell after cache wins", () => {
    expect(sw).toContain("event.waitUntil(network.catch(() => {}))");
    expect(sw).toContain("putShell(request, res.clone())");
  });
});

describe("instant cached lists", () => {
  it("snapshot is placeholderData, query still revalidates", () => {
    expect(offlineList).toContain("placeholderData: cachedSnapshot");
    expect(offlineList).not.toContain("initialData: cachedSnapshot");
  });
  it("loader-seeded SSR data is not overridden by a snapshot", () => {
    expect(offlineList).toContain("options.initialData !== undefined");
  });
});

describe("router + edge", () => {
  it("intent preload only, visited data kept 30 minutes", () => {
    expect(router).toContain('defaultPreload: "intent"');
    expect(router).not.toContain('defaultPreload: "viewport"');
    expect(router).toContain("gcTime: 30 * 60 * 1000");
  });
  it("public catalogue pages get edge SWR, assets immutable", () => {
    const bySource = Object.fromEntries(
      vercel.headers.map((h: any) => [h.source, h.headers[0].value]),
    );
    expect(bySource["/browse"]).toContain("stale-while-revalidate=600");
    expect(bySource["/assets/(.*)"]).toContain("immutable");
    expect(bySource["/sw.js"]).toContain("must-revalidate");
  });
});
