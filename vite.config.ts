// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro (build-only using cloudflare as a default target),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

/**
 * Emit /offline-assets.json in the client build: every JS/CSS/font file of
 * this release. public/sw.js precaches the whole list on install so every
 * screen's code is on the phone, not only screens opened while online —
 * otherwise opening Library/Downloads offline failed to load its code chunk
 * and showed the error page.
 */
function offlineAssetManifest() {
  return {
    name: "wesu-offline-asset-manifest",
    apply: "build" as const,
    generateBundle(this: any, _opts: unknown, bundle: Record<string, { fileName: string }>) {
      const envName = this.environment?.name;
      if (envName && envName !== "client") return;
      const files = Object.values(bundle)
        .map((f) => f.fileName)
        .filter((f) => /\.(js|css|woff2?)$/i.test(f) && !f.endsWith(".map"))
        .map((f) => "/" + f.replace(/^\/+/, ""));
      this.emitFile({
        type: "asset",
        fileName: "offline-assets.json",
        source: JSON.stringify({ files }),
      });
    },
  };
}

export default defineConfig({
  // The shared config defaults Nitro to Cloudflare. Keep that target for
  // local/Cloudflare previews, but make Vercel builds emit Vercel functions.
  // Vercel provides this environment variable during every deployment.
  nitro: {
    preset: process.env.VERCEL ? "vercel" : "cloudflare-module",
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    plugins: [offlineAssetManifest()],
    build: {
      // ES2019 syntax target: most listeners are on old Android phones
      // whose frozen WebViews choke on modern syntax (?. ?? logical
      // assignment, etc.). esbuild transpiles it all down; runtime APIs
      // used by the app (all ES2019 or older) need no polyfills.
      target: "es2019",
      rollupOptions: {
        external: ['crypto', 'node:crypto'],
        output: {
          // Split the ~840KB index bundle into cacheable vendor chunks so
          // repeat visits and route changes only download what changed.
          // Order matters: tanstack entries also match /react/, so test
          // the most specific packages first.
          manualChunks(id) {
            if (!id.includes("node_modules")) return;
            if (id.includes("@tanstack")) return "vendor-tanstack";
            if (id.includes("@supabase")) return "vendor-supabase";
            if (
              id.includes("/react/") ||
              id.includes("react-dom") ||
              id.includes("/scheduler/") ||
              id.includes("zustand")
            )
              return "vendor-react";
            // No catch-all: forcing every remaining dependency into one
            // "vendor" chunk dragged lazy-route-only libraries (zod,
            // form/chart/date helpers) into the FIRST download on every
            // page. Returning undefined lets Rollup place each module in
            // the chunk(s) that actually import it, so route-only code
            // stays behind its route's lazy boundary.
            return undefined;
          },
        },
        onwarn(warning, warn) {
          // Ignore warnings about external crypto module
          if (warning.code === 'MODULE_NOT_FOUND' && warning.message.includes('crypto')) {
            return;
          }
          warn(warning);
        },
      },
    },
    ssr: {
      // Don't externalize crypto for SSR - it's needed on the server
      noExternal: ['crypto', 'node:crypto'],
    },
    server: {
      hmr: {
        overlay: false, // Prevents full-screen error overlays from forcing reloads
      },
    },
  },
});
