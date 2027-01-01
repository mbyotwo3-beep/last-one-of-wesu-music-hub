import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  useNavigate,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { Loader2 } from "lucide-react";
import { recoveryHealingLine, useErrorRecovery } from "../components/RouteError";
import { importWithRetry } from "../lib/lazy-retry";
import { Toaster } from "@/components/ui/sonner";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { PlayerBar } from "../components/PlayerBar";
import { ThemeProvider, themeInitScript } from "../hooks/use-theme";
import { usePlatform } from "../hooks/use-platform";
import { BottomTabBar } from "../components/mobile/BottomTabBar";
import { OfflineLifecycle } from "../components/OfflineLifecycle";
import { OfflineChip } from "../components/OfflineChip";
import { PullToRefresh } from "../components/PullToRefresh";
import { ensureShellCache, reloadFresh, shellCacheSupported } from "../lib/offline-shell";
import { errorClass, resumeRefreshDecision } from "../lib/resume-recovery";
import { LAST_ROUTE_KEY, routeRestoreDecision } from "../lib/route-restore";
import {
  indexAssetFromHtml,
  indexAssetFromScripts,
  shouldAutoReload,
} from "../lib/stale-client";
import { OfflineRouteNotice } from "../components/OfflineRouteNotice";
import { isOfflineTransportFailure } from "../lib/loader-graceful";
import { MiniPlayer } from "../components/mobile/MiniPlayer";
import { StatusBarInit } from "../components/mobile/StatusBarInit";
import { ThemeToggle } from "../components/ThemeToggle";
import { registerDeepLinkHandler } from "../integrations/supabase/auth-deep-link";
import { usePlayer } from "../stores/player";
import { useCurrency } from "../stores/currency";
import { useServerFn } from "@tanstack/react-start";
import { FX_STALE_MS, getFxRate } from "../lib/fx.functions";


/**
 * Code that must NOT ride in the first download on a slow Zambian
 * connection:
 *  - desktop chrome (sidebar + navbar, incl. GlobalSearch): CSS-hidden on
 *    phones, so a phone was downloading and hydrating it for nothing. It
 *    now loads only when the viewport is actually lg+. The placeholders
 *    below hold the exact layout box (w-64 sidebar, h-16 navbar) so
 *    desktop does not shift while the chunk arrives.
 *  - NowPlayingSheet: only reachable after a track is playing and the
 *    mini-player is tapped; loads on first open (and is warmed at idle
 *    once a track exists, so the tap itself does not wait on the network).
 * React.lazy alone would still fetch at hydration render, so each is
 * gated on state that starts false on server AND first client render —
 * no hydration mismatch, and the fetch starts only when the gate opens.
 */
const LazySidebar = lazy(() =>
  importWithRetry(() => import("../components/AppleMusicSidebar")).then((m) => ({ default: m.AppleMusicSidebar })),
);
const LazyNavbar = lazy(() =>
  importWithRetry(() => import("../components/Navbar")).then((m) => ({ default: m.Navbar })),
);
const LazyNowPlayingSheet = lazy(() =>
  importWithRetry(() => import("../components/mobile/NowPlayingSheet")).then((m) => ({ default: m.NowPlayingSheet })),
);

/**
 * A lazy chunk that fails (deploy skew, weak link) must never take the
 * whole app to the root fault screen: play/preview opens the NowPlaying
 * sheet chunk, and its import dying used to replace everything — player
 * included — with "This page didn't load". Heal silently once via the
 * shared recovery (stale chunk → one reload); if healing is not possible
 * or already tried, render the layout fallback and keep the app alive.
 */
class LazyChunkBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { error: unknown }
> {
  state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  componentDidCatch(error: unknown) {
    console.error("[lazy-chunk]", error);
  }
  render() {
    if (this.state.error) return <LazyChunkHealer error={this.state.error} fallback={this.props.fallback} />;
    return this.props.children;
  }
}

function LazyChunkHealer({ error, fallback }: { error: unknown; fallback: ReactNode }) {
  const { healing, recovery } = useErrorRecovery(error);
  if (!healing) return <>{fallback}</>;
  return (
    <div className="px-6 py-10 text-center" role="status">
      <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground mb-3" aria-hidden="true" />
      <p className="text-muted-foreground text-sm">{recoveryHealingLine(recovery)}</p>
    </div>
  );
}

/** Render `Component` only once `when` first becomes true (then keep it). */
function GatedLazy({
  when,
  component: Component,
  fallback = null,
}: {
  when: boolean;
  component: ComponentType;
  fallback?: ReactNode;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (when) setArmed(true);
  }, [when]);
  if (!armed) return <>{fallback}</>;
  return (
    <LazyChunkBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        <Component />
      </Suspense>
    </LazyChunkBoundary>
  );
}

/**
 * Hydrates the currency store with the live USD→ZMW rate once per session.
 * USD stays display-only — every charge settles in Kwacha; this only keeps
 * the "$x.xx" estimates at the real market rate instead of a stale guess.
 */
function FxRateHydrator() {
  const fxFn = useServerFn(getFxRate);
  const setZmwPerUsd = useCurrency((s) => s.setZmwPerUsd);
  // Display-only estimate with a sane default already in the store: never
  // let it compete with the page's own data on a slow connection. It fires
  // at idle (or after 2.5s at the latest) instead of during hydration.
  const [due, setDue] = useState(false);
  useEffect(() => {
    const ric = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }
    ).requestIdleCallback;
    if (typeof ric === "function") {
      const id = ric(() => setDue(true), { timeout: 2500 });
      return () =>
        (
          window as unknown as { cancelIdleCallback?: (id: number) => void }
        ).cancelIdleCallback?.(id);
    }
    const t = setTimeout(() => setDue(true), 2500);
    return () => clearTimeout(t);
  }, []);
  const { data } = useQuery({
    queryKey: ["fx-rate"],
    queryFn: () => fxFn(),
    enabled: due,
    staleTime: FX_STALE_MS,
    gcTime: FX_STALE_MS,
    retry: 1,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (data && typeof data.zmwPerUsd === "number") {
      setZmwPerUsd(data.zmwPerUsd);
    }
  }, [data, setZmwPerUsd]);
  return null;
}

/**
 * Viewport width below Tailwind's `lg` breakpoint. Starts as `true` so the
 * server render matches the first client render (a phone-sized toast set); a
 * desktop visitor gets one layout shift instead, which is harmless.
 */
function useIsPhone(): boolean {
  const [isPhone, setIsPhone] = useState(true);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 1023px)");
    const update = () => setIsPhone(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return isPhone;
}

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      {/* React hoists this into <head>: a 404 must never be indexed.
          A hoisted <title> would duplicate the root title, so only robots is added. */}
      <meta name="robots" content="noindex, nofollow" />
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  // Root catches what no route claimed — route-chunk import deaths on
  // back navigation land here, bypassing every route errorComponent.
  // Heal the known transient classes once (stale chunk → reload, auth →
  // refresh, aborted/network → revalidate) before drawing the fault
  // screen, exactly as RouteError does.
  const { healing, recovery } = useErrorRecovery(error);
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  if (healing) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4" role="status">
        <div className="text-center">
          <Loader2 className="mx-auto size-7 animate-spin text-muted-foreground mb-4" aria-hidden="true" />
          <p className="text-muted-foreground text-sm">{recoveryHealingLine(recovery)}</p>
        </div>
      </div>
    );
  }

  // The root boundary catches failures no route claimed, so it is the LAST place
  // a connectivity error can surface. Without this, losing signal on an
  // unrouted URL showed "Something went wrong on our end" — blaming us for the
  // listener's data plan.
  if (isOfflineTransportFailure(error)) {
    return <OfflineRouteNotice what="this page" />;
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              // A dead chunk reference cannot heal in place (React.lazy
              // caches the rejection) and plain reload re-races the stale
              // shell — go fresh. Other faults retry in place.
              if (errorClass(error) === "stale-chunk") {
                reloadFresh();
                return;
              }
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        // interactive-widget=resizes-content: the keyboard resizes the layout
        // viewport (instead of overlaying it) so focused inputs stay reachable
        // and no phantom space appears. Ignored where unsupported.
        content:
          "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",
      },
      // theme-color follows the actual surfaces (white / #0a0a0a), not the
      // old cream that matched neither theme nor the manifest.
      {
        name: "theme-color",
        media: "(prefers-color-scheme: light)",
        content: "#ffffff",
      },
      {
        name: "theme-color",
        media: "(prefers-color-scheme: dark)",
        content: "#0a0a0a",
      },
      { title: "Wesu+ — Music Streaming" },
      {
        name: "description",
        content:
          "Stream Zambian and African music. Buy songs and albums with Mobile Money or card.",
      },
      { name: "author", content: "Wesu+" },
      { property: "og:title", content: "Wesu+ — Music Streaming" },
      {
        property: "og:description",
        content:
          "Stream Zambian and African music. Buy songs and albums with Mobile Money or card.",
      },
      { property: "og:type", content: "website" },
      // No root og:url: it would claim the homepage URL on every subpage.
      // Detail routes set their own og:url; canonicals carry the rest.
      { property: "og:locale", content: "en_ZM" },
      { property: "og:site_name", content: "Wesu+" },
      {
        property: "og:image",
        content: "https://www.wesuplus.com/images/wesu-logo-full.png",
      },
      { property: "og:image:width", content: "1920" },
      { property: "og:image:height", content: "787" },
      { property: "og:image:alt", content: "Wesu+ logo" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:site", content: "@wesuplus" },
      { name: "twitter:title", content: "Wesu+ — Music Streaming" },
      {
        name: "twitter:description",
        content:
          "Wesu+ Music is a free and premium music streaming platform with song/album purchases and artist tools.",
      },
      {
        name: "twitter:image",
        content: "https://www.wesuplus.com/images/wesu-logo-full.png",
      },
      { name: "twitter:image:alt", content: "Wesu+ logo" },
      {
        "script:ld+json": {
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              "@id": "https://www.wesuplus.com/#organization",
              name: "Wesu+",
              url: "https://www.wesuplus.com/",
              logo: "https://www.wesuplus.com/images/wesu-logo-full.png",
            },
            {
              "@type": "WebSite",
              "@id": "https://www.wesuplus.com/#website",
              name: "Wesu+",
              url: "https://www.wesuplus.com/",
              publisher: { "@id": "https://www.wesuplus.com/#organization" },
              inLanguage: "en-ZM",
              potentialAction: {
                "@type": "SearchAction",
                target: {
                  "@type": "EntryPoint",
                  urlTemplate: "https://www.wesuplus.com/search?q={search_term_string}",
                },
                "query-input": "required name=search_term_string",
              },
            },
          ],
        },
      },
      // iOS home-screen app metadata. These are <meta> tags; listing them under
      // links rendered invalid <link> elements and broke hydration on every page.
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "Wesu+" },
    ],
    links: [
      { rel: "icon", href: "/favicon.png", type: "image/png", sizes: "192x192" },
      { rel: "apple-touch-icon", href: "/images/apple-touch-icon.png", sizes: "180x180" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "stylesheet", href: appCss },
      // PageSpeed 23 Dec: the Google Fonts stylesheet was render-blocking
      // (750ms chain: css -> woff2) for a font stack that already leads
      // with the system font (-apple-system/SF Pro in styles.css). System
      // stack only now: zero font download, zero chain, native feel.
      // Supabase preconnect was unused on first paint (media is R2; auth
      // calls happen after hydration) — dropped. R2 covers load as no-cors
      // <img>, so the preconnect must NOT carry crossorigin or Chrome
      // warms a connection the image loads cannot reuse (est. 300ms LCP).
      { rel: "preconnect", href: "https://231415d20c628abc20c285627e045eb0.r2.cloudflarestorage.com" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="font-sans bg-background text-foreground" suppressHydrationWarning>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const platform = usePlatform();
  const router = useRouter();
  // Where the listener was: recorded on every navigation so a process-kill
  // relaunch resumes there instead of the app opening at home every time.
  const fullPath = useRouterState({
    // searchStr is the string form; location.search is a parsed object that
    // cannot be string-concatenated (hard-crashes SSR renders).
    select: (s) => s.location.pathname + (s.location.searchStr ?? ""),
  });
  useEffect(() => {
    if (platform !== "native") return;
    try {
      localStorage.setItem(LAST_ROUTE_KEY, fullPath);
    } catch {
      /* best-effort: private mode just opens home, the pre-fix behaviour */
    }
  }, [platform, fullPath]);
  // Restore it ONCE at native boot. Recording above cannot run first in the
  // same paint, so the initial value of fullPath is the booted location ("/")
  // — restoring pushes history and the NEXT paint's write records real routes.
  useEffect(() => {
    if (platform !== "native") return;
    try {
      const stored = localStorage.getItem(LAST_ROUTE_KEY);
      const decision = routeRestoreDecision({
        isNative: platform === "native",
        currentPath: router.state.location.pathname,
        stored,
      });
      if (decision.action === "restore" && decision.to) router.history.push(decision.to);
    } catch {
      /* private mode: open home */
    }
    // Once per boot, deliberately narrow deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform]);

  // MiniPlayer reserves ~4rem above the 4rem tab bar only when a track is
  // loaded — don't leave dead whitespace on track-less pages.
  const hasTrack = usePlayer((s) => !!s.track);
  const nowPlayingOpen = usePlayer((s) => s.nowPlayingOpen);
  // Warm the sheet chunk at idle once a track exists so the first tap on
  // the mini-player opens instantly instead of waiting on a slow fetch.
  const [sheetWarm, setSheetWarm] = useState(false);
  useEffect(() => {
    if (!hasTrack || sheetWarm) return;
    const t = setTimeout(() => setSheetWarm(true), 4000);
    return () => clearTimeout(t);
  }, [hasTrack, sheetWarm]);

  // Install the offline shell cache.
  //
  // Without this the app cannot start with the data off at all: it is SSR, so
  // there is no document to load, and every offline feature (the encrypted
  // vault, offline mode, the list snapshots) lives inside the React tree that
  // never boots. The same is true of a desktop browser tab: an offline F5 or
  // reload could not render without this shell. Spotify-style offline is
  // supposed to look the same everywhere, so this registers on the open web
  // too, not only in the APK. Registering is deferred until after load so it
  // never competes with first paint, and a failure is deliberately swallowed
  // — the app must still boot online if a worker will not register.
  useEffect(() => {
    if (!shellCacheSupported()) return;
    const go = () => void ensureShellCache();
    if (document.readyState === "complete") {
      go();
      return;
    }
    window.addEventListener("load", go, { once: true });
    return () => window.removeEventListener("load", go);
  }, []);

  // Self-heal a stale installed shell. The service worker keeps hashed assets
  // forever; if a navigation fetch fails it serves the cached HTML, and the app
  // keeps running an older bundle whose server-fn ids no longer match the live
  // deploy (pages then render as false "no music" / no results). Wait until the
  // first data reads have settled, compare the loaded index bundle with the live
  // HTML, and reload once per five minutes if they differ.
  useEffect(() => {
    if (platform !== "native") return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled || !navigator.onLine) return;
      try {
        const KEY = "wesu:stale-check-at";
        const last = Number(sessionStorage.getItem(KEY) || 0);
        const html = await fetch("/", { cache: "no-store" }).then((r) => r.text());
        if (cancelled) return;
        const live = indexAssetFromHtml(html);
        const loaded = indexAssetFromScripts(
          Array.from(document.scripts)
            .map((s) => s.src)
            .filter(Boolean),
        );
        if (
          shouldAutoReload({
            isNative: true,
            online: navigator.onLine,
            loaded,
            live,
            lastCheckMs: Number.isFinite(last) ? last : 0,
            nowMs: Date.now(),
          })
        ) {
          try {
            sessionStorage.setItem("wesu:stale-check-at", String(Date.now()));
          } catch {
            /* private mode: still reload, cooldown is best-effort */
          }
          reloadFresh();
        }
      } catch {
        /* offline or a failed fetch: keep running the current bundle */
      }
    }, 9000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [platform]);

  // Register deep link auth handler on native platforms (Req 18.3)
  useEffect(() => {
    if (platform === "native") {
      const cleanup = registerDeepLinkHandler();
      return cleanup;
    }
  }, [platform]);

  // Resume from a long background: doze froze autoRefreshToken, so the next
  // burst of server calls would otherwise race the silent token refresh and
  // lose with 401-class route errors. One refresh fires the moment the app
  // becomes visible again, BEFORE any query needs the token. Pure rule in
  // resume-recovery; failures here are silent because the route error
  // surface can still heal the burst it causes.
  useEffect(() => {
    if (platform !== "native") return;
    let hiddenAt = document.visibilityState === "hidden" ? Date.now() : 0;
    const onVisibility = () => {
      if (document.visibilityState !== "visible") {
        hiddenAt = Date.now();
        return;
      }
      const hiddenForMs = hiddenAt ? Date.now() - hiddenAt : 0;
      if (resumeRefreshDecision({ hiddenForMs, online: navigator.onLine !== false }) !== "refresh") {
        return;
      }
      import("@/lib/session-resume")
        .then(({ refreshSessionIfStale }) => refreshSessionIfStale())
        .catch(() => {
          /* the route error surface heals what it causes; nothing to report */
        });
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [platform]);

  // Password-recovery deep links (native): route to the reset form once the
  // session lands. The flag backs navigation if the event fires early.
  const navigate = useNavigate();
  useEffect(() => {
    if (platform !== "native") return;
    const goReset = () => navigate({ to: "/reset-password" });
    window.addEventListener("wesu:recovery", goReset);
    try {
      if (sessionStorage.getItem("recovery_pending") === "1") {
        sessionStorage.removeItem("recovery_pending");
        goReset();
      }
    } catch {
      /* ignore */
    }
    return () => window.removeEventListener("wesu:recovery", goReset);
  }, [platform, navigate]);

  // STABILITY: single stable tree — Outlet + audio engine never unmount on
  // resize/rotate. Responsive switching is CSS-only (hidden lg:*) so upload
  // File objects, form state, and playback survive breakpoint changes.
  // (Toast placement is the one exception — it needs a JS media query because
  // Sonner takes a `position` prop, not a class.)
  const isPhone = useIsPhone();
  // Wesu Artists app shell: artists/labels only, no listener chrome.
  // The shell deep-links to the existing artist/label surfaces, so the
  // artists-app context must follow the user there (and to sign-in/apply)
  // for the rest of the session — otherwise the listener tab bar/player
  // reappear inside the artists-only app and offer an escape into listener
  // features. Entering /wesu-artists sets the flag; ordinary listener
  // routes are never affected, so the live listener site/app is unchanged.
  const pathname = fullPath.split("?")[0];
  // Start false so first client render matches SSR (reading sessionStorage
  // in the initializer caused React hydration error #418); the effect
  // below restores the flag immediately after mount.
  const [artistsAppSession, setArtistsAppSession] = useState(false);
  useEffect(() => {
    try {
      if (sessionStorage.getItem("wesu_artists_app") === "1") setArtistsAppSession(true);
    } catch {
      /* private mode */
    }
  }, []);
  useEffect(() => {
    if (pathname.startsWith("/wesu-artists")) {
      try {
        sessionStorage.setItem("wesu_artists_app", "1");
      } catch {
        /* private mode: shell route itself still hides chrome */
      }
      setArtistsAppSession(true);
    }
  }, [pathname]);
  // Artist/label surfaces are never listener surfaces: no listener tab
  // bar/player there for anyone, however they arrived (shell, deep link,
  // or native relaunch restoring the last route).
  const ARTIST_LABEL_ROUTES = [
    "/artist-studio",
    "/artist-dashboard",
    "/artist-profile-edit",
    "/label-dashboard",
  ];
  // Shared routes hide listener chrome only in artists-app context.
  const ARTISTS_APP_ROUTES = ["/auth", "/become-artist", "/apply-label", "/terms-artist"];
  const isArtistsApp =
    pathname.startsWith("/wesu-artists") ||
    ARTIST_LABEL_ROUTES.includes(pathname) ||
    (artistsAppSession && ARTISTS_APP_ROUTES.includes(pathname));
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <StatusBarInit />
        <PullToRefresh />
        <FxRateHydrator />
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground"
        >
          Skip to content
        </a>
        <div className="flex min-h-screen">
          {!isArtistsApp && (<div className="hidden lg:block shrink-0">
            <GatedLazy
              when={!isPhone}
              component={LazySidebar}
              fallback={
                <div
                  aria-hidden
                  className="hidden lg:block w-64 h-screen sticky top-0 bg-sidebar/80 border-r border-border"
                />
              }
            />
          </div>)}
          <div className="flex-1 flex flex-col min-w-0">
            {!isArtistsApp && (<div className="hidden lg:block">
              <GatedLazy
                when={!isPhone}
                component={LazyNavbar}
                fallback={
                  <div
                    aria-hidden
                    className="sticky top-0 z-50 border-b border-border bg-background/95 h-16"
                  />
                }
              />
            </div>)}
            {/* Mobile top bar — CSS-only, never unmounts Outlet */}
            {!isArtistsApp && (<header className="lg:hidden fixed top-0 inset-x-0 z-40 flex items-center justify-between px-4 h-[calc(var(--safe-area-inset-top,env(safe-area-inset-top))+3rem)] pt-[var(--safe-area-inset-top,env(safe-area-inset-top))] bg-background/95 backdrop-blur border-b border-border">
              <Link to="/" aria-label="Wesu+ home" className="flex items-center gap-2">
<img src="/images/wesu-logo-256.png" alt="" width={98} height={40} decoding="async" className="h-8 w-auto" />
              </Link>
              {/* Offline is a status, not a notification. It lives in the bar
                  and never pushes the page down — see OfflineChip. */}
              <div className="flex items-center gap-2">
                <OfflineChip />
                <ThemeToggle />
              </div>
            </header>)}
            <main
              id="main-content"
              tabIndex={-1}
              className={isArtistsApp ? "flex-1 outline-none pt-[var(--safe-area-inset-top,env(safe-area-inset-top))]" : `flex-1 outline-none pt-[calc(var(--safe-area-inset-top,env(safe-area-inset-top))+3rem)] lg:pt-0 lg:pb-0 ${hasTrack ? "pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom))+7.5rem)]" : "pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom))+4rem)]"}`}
            >
              <OfflineLifecycle />
              <Outlet />
            </main>
            {/* Single audio engine + desktop UI. Stays mounted at all
                breakpoints (CSS-hidden on mobile) so playback + queue survive
                resize/rotate. Mobile MiniPlayer/Sheet are UI-only and share
                the same window.__wesuAudio singleton. */}
            {!isArtistsApp && (<div className="hidden lg:block">
              <PlayerBar />
            </div>)}
            {/* Mobile UI — CSS-only, never unmounts Outlet */}
            {!isArtistsApp && (<div className="lg:hidden">
              <MiniPlayer />
              <GatedLazy when={nowPlayingOpen || sheetWarm} component={LazyNowPlayingSheet} />
              <BottomTabBar />
            </div>)}
          </div>
        </div>
        {/* Bottom-centre on phones: at top-right a ~356px toast covered the
            logo and theme toggle for its whole lifetime. Desktop keeps the
            corner placement. */}
        <Toaster position={isPhone ? "bottom-center" : "top-right"} />
      </ThemeProvider>
    </QueryClientProvider>
  );
}
