package com.wesu.music;

import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.view.View;
import android.view.Window;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

/**
 * The app is a fullscreen shell around the Wesu+ site — there is intentionally
 * no address bar and no raw URL is ever shown to users (Facebook-style).
 *
 * When the main page fails to load (offline, DNS, server down), the system
 * WebView would otherwise render its default "page not available" screen
 * including the failing URL as a visible link. This client intercepts
 * main-frame errors and shows a branded local page instead. The failing URL
 * is kept in memory for retry only and is never displayed.
 */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local bridge for background-playback priority (WesuPlaybackService).
        // MUST be registered BEFORE super.onCreate: BridgeActivity creates
        // the Bridge (and instantiates every plugin) inside super.onCreate,
        // so registering afterwards appends to a builder list nobody reads
        // again — the plugin silently never exists in JS. That was the state
        // through v44: no foreground-service hold, no first-play notification
        // ask, no battery-exemption nudge, all swallowed by JS best-effort
        // catches. Same package — no import needed.
        registerPlugin(WesuPlaybackPlugin.class);
        super.onCreate(savedInstanceState);
        // POST_NOTIFICATIONS is deliberately NOT requested here. A prompt on
        // first launch, before the listener has heard a note, is the one
        // most likely to be denied — and a denial here also burns the
        // contextual ask. JS asks once on first play instead
        // (ensurePlaybackNotificationPermission -> WesuPlayback
        // .requestNotificationPermission), which only works now that the
        // plugin above actually registers.
        registerBackCallback();
        installSingleCountInsets();
        Bridge bridge = getBridge();
        // Must be set before the client is installed: the client's very first
        // request may arrive synchronously during loadUrl and needs this.
        OfflineShell.AppContextHolder.set(getApplicationContext());
        if (bridge != null && bridge.getWebView() != null) {
            tuneWebViewForSmoothness(bridge.getWebView());
            bridge.getWebView().setWebViewClient(new WesuWebViewClient(bridge));
        }
        checkWebViewIsUsable(bridge);
    }

    /**
     * Single-count system-bar insets — the installed-app layout fix.
     *
     * Capacitor 8's SystemBars plugin, on WebView &lt; 140, pads the decor
     * view by the status/nav bar heights (native reservation) while the
     * page CSS ALSO adds env(safe-area-inset-*) in the header, tab bar and
     * main clearance. The bars were counted twice: a strip of dead space
     * at the top and a bigger one at the bottom, app only — the website
     * has no native reservation, so it never showed there.
     *
     * This listener replaces the plugin's (registered during
     * super.onCreate, so installing ours afterwards wins): decor padding
     * stays 0 (edge-to-edge, Apple-Music style), the real insets are
     * injected once as --safe-area-inset-* CSS variables, and the page
     * reads var(--safe-area-inset-*, env(...)) — the variable wins in the
     * app, env() is the unchanged fallback on the website. Insets pass
     * through to the WebView untouched except IME: while the keyboard is
     * up, decor bottom padding tracks it (adjustResize) and the injected
     * bottom inset drops to 0 so the tab bar is not lifted twice.
     */
    private void installSingleCountInsets() {
        try {
            Window window = getWindow();
            WindowCompat.setDecorFitsSystemWindows(window, false);
            View decor = window.getDecorView();
            ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
                Insets bars = insets.getInsets(
                        WindowInsetsCompat.Type.systemBars()
                                | WindowInsetsCompat.Type.displayCutout());
                Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
                boolean keyboardVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
                v.setPadding(0, 0, 0, keyboardVisible ? ime.bottom : 0);
                injectSafeAreaVars(bars, keyboardVisible);
                return insets;
            });
            ViewCompat.requestApplyInsets(decor);
        } catch (Throwable ignored) {
            // Cosmetics must never block a launch; worst case the plugin's
            // own listener (already replaced only on success above the
            // throw point) or the platform default still applies.
        }
    }

    private void injectSafeAreaVars(Insets bars, boolean keyboardVisible) {
        Bridge bridge = getBridge();
        if (bridge == null || bridge.getWebView() == null) return;
        float density = getResources().getDisplayMetrics().density;
        int top = Math.round(bars.top / density);
        int right = Math.round(bars.right / density);
        int bottom = keyboardVisible ? 0 : Math.round(bars.bottom / density);
        int left = Math.round(bars.left / density);
        String script = "try{var s=document.documentElement.style;"
                + "s.setProperty('--safe-area-inset-top','" + top + "px');"
                + "s.setProperty('--safe-area-inset-right','" + right + "px');"
                + "s.setProperty('--safe-area-inset-bottom','" + bottom + "px');"
                + "s.setProperty('--safe-area-inset-left','" + left + "px');"
                + "}catch(e){}";
        bridge.getWebView().post(() -> {
            try {
                bridge.getWebView().evaluateJavascript(script, null);
            } catch (Throwable ignored) {}
        });
    }

    /**
     * Apple-Music-feel scroll and playback smoothness, done in the shell where
     * it costs nothing in the web bundle. Each setting is independent and
     * guarded: a WebView that rejects one must still get the others.
     *
     *  - setOffscreenPreRaster: rasterise while the app is animating back
     *    (recents, notification shade), so the first frame after a resume is
     *    the real page instead of a flash of blank.
     *  - Renderer priority: the activity is routinely paused — with the shade
     *    player open or after back (which backgrounds the app, never kills
     *    playback). The default policy may tear the renderer down in that
     *    state and rebuild it cold on return (visible jank + scroll jump).
     *    Keeping it alive while the process lives removes that resume cost.
     *  - Media without gesture: a music app must be able to resume playback
     *    programmatically (queue advance, reconnect after offline) — waiting
     *    for a tap is both unnecessary and wrong here.
     */
    private void tuneWebViewForSmoothness(WebView webView) {
        try {
            WebSettings s = webView.getSettings();
            if (Build.VERSION.SDK_INT >= 23) {
                s.setOffscreenPreRaster(true);
            }
            if (Build.VERSION.SDK_INT >= 29) {
                // IMPORTANT + never waived: the default policy tears the
                // renderer down whenever the activity is paused (shade player
                // open, app backgrounded by back) and rebuilds it cold on
                // return — the visible jank and scroll jump this targets.
                webView.setRendererPriorityPolicy(
                        WebView.RENDERER_PRIORITY_IMPORTANT,
                        /* waiveWhenNotVisible */ false);
            }
            s.setMediaPlaybackRequiresUserGesture(false);
            // Hardening Capacitor leaves loose. Each is a no-op for how the
            // app already behaves — they pin today's behaviour so a config
            // or plugin change cannot silently widen it:
            //  - Geolocation: Capacitor enables it in the WebView, but the
            //    app declares no location permission and never asks where
            //    the listener is. Off, so no page can prompt for it.
            //  - File access: nothing in the shell loads file:// in the
            //    WebView (error page is loadDataWithBaseURL, offline shell
            //    reads assets natively, staged audio goes to the native
            //    player). Default is already false on API 30+; pin it for
            //    the API 24-29 floor. Content access stays ON — artist
            //    uploads pick files through <input type=file>, which the
            //    WebView reads back as content:// URIs.
            //  - Mixed content: never let an https page pull http
            //    subresources (Capacitor's default unless allowMixedContent
            //    is set — pin it here too).
            //  - Safe Browsing: on explicitly (default on API 26+).
            s.setGeolocationEnabled(false);
            s.setAllowFileAccess(false);
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            if (Build.VERSION.SDK_INT >= 26) {
                s.setSafeBrowsingEnabled(true);
            }
        } catch (Throwable ignored) {
            // Cosmetics must never block a launch.
        }
    }

    /**
     * Predictive-back twin of onBackPressed below.
     *
     * With targetSdk 36 on Android 16, predictive back is on by default and
     * the system dispatches back through OnBackPressedDispatcher instead of
     * calling Activity.onBackPressed — so the override alone stops running
     * and Capacitor's App plugin callback (registered during super.onCreate,
     * goBack-or-do-nothing, no JS backButton listener exists) takes over:
     * back at the root would do nothing instead of backgrounding the app.
     * Registering after super.onCreate makes this callback the most recent,
     * so the dispatcher runs it first. On pre-predictive devices the
     * framework still calls onBackPressed directly and the dispatcher is
     * never consulted, so the two paths cannot double-fire.
     *
     * If JS ever adds an App 'backButton' listener, remove this callback —
     * it would pre-empt that event.
     */
    private void registerBackCallback() {
        try {
            getOnBackPressedDispatcher().addCallback(
                    this,
                    new androidx.activity.OnBackPressedCallback(true) {
                        @Override
                        public void handleOnBackPressed() {
                            handleBack();
                        }
                    });
        } catch (Throwable ignored) {
            // onBackPressed below still covers pre-predictive devices.
        }
    }

    private void handleBack() {
        Bridge bridge = getBridge();
        if (bridge != null && bridge.getWebView() != null && bridge.getWebView().canGoBack()) {
            bridge.getWebView().goBack();
        } else {
            moveTaskToBack(true);
        }
    }

    /**
     * REMOVED IN vc34 — ServiceWorkerController.
     *
     * This was the vc32 attempt at offline. It does not work here and never
     * could, which took a real tester report and a read of Capacitor's source to
     * establish.
     *
     * Configuring ServiceWorkerController does let the WebView ask the worker
     * about a request — but only for requests that reach the WebView's own
     * pipeline. Capacitor answers first:
     *
     *     BridgeWebViewClient.shouldInterceptRequest
     *       -> WebViewLocalServer.shouldInterceptRequest
     *          -> isMainUrl("https://www.wesuplus.com/")  == true
     *          -> handleProxyRequest  (its own HttpURLConnection)
     *
     * So the worker was registered, reported itself as controlling the page, and
     * was never consulted for a single navigation. The vc33 build showed the
     * branded offline error page while the worker sat there claiming control.
     *
     * public/sw.js is NOT removed. In a desktop browser it works, and it is the
     * mechanism there. It is only the Android WebView that cannot reach it.
     * OfflineShell now does the job natively, network-first with a cache
     * fallback, which is the same order the worker uses.
     */

    /**
     * The app IS a web page, so the phone's Android System WebView is the
     * runtime. On cheap and older devices (very common on the Transsion and
     * Samsung lines) that WebView is a leftover build that can no longer be
     * updated from the Play Store — so the app installs fine and then renders
     * a blank shell or crashes on modern syntax. minSdk cannot fix that.
     *
     * Detecting it lets us say something useful instead. The WebView exposes
     * its version as a Chrome major version, so anything below the last
     * version that still supports the bundle we ship is refused up front with
     * a clear instruction to update Android System WebView / Chrome.
     */
    private void checkWebViewIsUsable(Bridge bridge) {
        try {
            if (bridge == null || bridge.getWebView() == null) return;
            // getCurrentWebViewPackage() only exists on API 26+. On Android
            // 7.0/7.1 (our minSdk 24) the call itself throws NoSuchMethodError
            // — an Error, not an Exception — which the old catch missed and
            // crashed the app on launch. Those devices skip the version gate
            // and load normally; if their WebView is too old the normal error
            // page still catches failures.
            if (Build.VERSION.SDK_INT < 26) return;
            String version = android.webkit.WebView.getCurrentWebViewPackage() == null
                    ? null
                    : android.webkit.WebView.getCurrentWebViewPackage().versionName;
            int major = parseChromeMajor(version);
            // 105 is the floor for the CSS/JS features the app bundle relies
            // on (container queries, :has(), nested CSS in the UI kit).
            final int MIN_MAJOR = 105;
            if (major > 0 && major < MIN_MAJOR) {
                bridge.getWebView().loadDataWithBaseURL(
                        null,
                        outdatedWebViewPage(version, MIN_MAJOR),
                        "text/html",
                        "utf-8",
                        null);
            }
        } catch (Throwable ignored) {
            // Never block a launch on the check itself (covers both
            // Exceptions and Errors such as NoSuchMethodError on old runtimes).
        }
    }

    /** "120.0.6099.144" → 120. Returns 0 when the version is unreadable. */
    private static int parseChromeMajor(String versionName) {
        if (versionName == null) return 0;
        int dot = versionName.indexOf('.');
        String head = dot > 0 ? versionName.substring(0, dot) : versionName;
        try {
            return Integer.parseInt(head.trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private String outdatedWebViewPage(String version, int minMajor) {
        String safeVersion = version == null ? "out of date" : version.replaceAll("[^0-9A-Za-z. ]", "");
        return "<!doctype html><html><head><meta name=\"viewport\" "
                + "content=\"width=device-width,initial-scale=1\"><style>"
                + "body{margin:0;min-height:100vh;display:flex;align-items:center;"
                + "justify-content:center;background:#0b0b0d;color:#fff;"
                + "font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;"
                + "text-align:center;padding:24px}"
                + ".c{max-width:22rem}h1{font-size:1.25rem;margin:0 0 12px}"
                + "p{color:#b9b9c2;line-height:1.5;font-size:.95rem;margin:0 0 8px}"
                + "code{background:#1c1c1e;padding:2px 6px;border-radius:6px}"
                + "</style></head><body><div class=\"c\">"
                + "<h1>Please update Android System WebView</h1>"
                + "<p>Wesu+ needs a newer Android System WebView to run. Your phone has "
                + "version <code>"
                + safeVersion
                + "</code>, and we need <code>"
                + minMajor
                + "+</code>.</p>"
                + "<p>Open the Play Store, search for <b>Android System WebView</b> "
                + "(or <b>Chrome</b>), tap <b>Update</b>, then reopen Wesu+.</p>"
                + "<p>Your music and downloads are safe — nothing has been lost.</p>"
                // After updating, the user returns to a page with no way back
                // into the app (this HTML replaced the app URL). Offer reload.
                + "<p><a href=\"https://www.wesuplus.com/\" style=\"display:inline-block;"
                + "margin-top:8px;padding:12px 32px;border-radius:999px;"
                + "background:#f5c518;color:#111;text-decoration:none;"
                + "font-weight:700\">Try again</a></p>"
                + "</div></body></html>";
    }

    /**
     * Spotify-style back behavior: navigate web history when there is any,
     * otherwise send the app to the background INSTEAD of finishing the
     * activity — so music keeps playing and the back button never kills
     * playback. Reopening restores the exact state.
     */
    @Override
    public void onBackPressed() {
        // Pre-predictive-back path; registerBackCallback is the Android 16+
        // twin. Both funnel into handleBack so they cannot drift.
        handleBack();
    }

    private static class WesuWebViewClient extends BridgeWebViewClient {

        private static final String ERROR_PAGE = "file:///android_asset/error.html";
        /** Base URL the error page is loaded under, via loadDataWithBaseURL. */
        private static final String ERROR_BASE = "https://www.wesuplus.com/";
        private static final String RETRY_SCHEME = "wesuapp";

        /** Last main-frame URL that failed — used for retry, never displayed. */
        private String lastFailedUrl;

        /**
         * Kept so readAsset can reach the APK's assets. getAssets() is an
         * Activity method and this client is static, so it has to be passed in.
         */
        private final android.content.Context appContext;

        WesuWebViewClient(Bridge bridge) {
            super(bridge);
            android.content.Context ctx = null;
            try {
                if (bridge != null && bridge.getWebView() != null) {
                    ctx = bridge.getWebView().getContext();
                }
            } catch (Throwable ignored) {
                // No context is survivable: readAsset returns null and the
                // caller falls back to loadUrl.
            }
            this.appContext = ctx != null ? ctx.getApplicationContext() : null;
        }

        /**
         * WHY THIS EXISTS — the offline bug, at its actual root
         *
         * With server.url set, Capacitor classifies https://www.wesuplus.com/ as
         * THE MAIN URL and routes every request through handleProxyRequest, which
         * opens its own HttpURLConnection. See
         * WebViewLocalServer.shouldInterceptRequest -> isMainUrl ->
         * handleProxyRequest, around line 210 of that file.
         *
         * That is fatal for a service worker. The proxy answers the request
         * before the WebView's service-worker machinery is ever consulted, so
         * public/sw.js could be registered, report itself as controlling the
         * page, and still never serve a single navigation. Offline simply could
         * not work, which is exactly what a tester reported.
         *
         * The fix is to load the shell from the APK instead. The client bundle
         * already ships in assets/public/client, so a WebViewAssetLoader can serve
         * it from disk with no network at all.
         *
         * It is a FALLBACK, not a replacement: if the network works, the request
         * returns null and Capacitor's normal proxy handles it, so listeners
         * still get the live site and every web fix reaches them with no rebuild.
         */
        @Override
        public android.webkit.WebResourceResponse shouldInterceptRequest(
                WebView view, WebResourceRequest request) {
            try {
                if (request == null || request.getUrl() == null) return null;
                if (!"GET".equalsIgnoreCase(request.getMethod())) return null;

                android.net.Uri uri = request.getUrl();
                String host = uri.getHost();
                if (host == null) return null;
                // Exact host, not endsWith: "evil-wesuplus.com" must not match.
                if (!"www.wesuplus.com".equals(host)) return null;

                android.webkit.WebResourceResponse resolved = OfflineShell.resolve(
                        request.getUrl().toString(), request.getRequestHeaders());
                // null means "not ours to answer", so the normal path runs.
                if (resolved != null) return resolved;
            } catch (Throwable ignored) {
                // Any failure falls through to the normal network path.
            }
            return super.shouldInterceptRequest(view, request);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request != null && request.isForMainFrame()) {
                showErrorPage(view, request.getUrl().toString());
            } else {
                super.onReceivedError(view, request, error);
            }
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
            // Pre-API-23 callback is main-frame only.
            showErrorPage(view, failingUrl);
        }

        @Override
        public void onReceivedHttpError(
                WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
            // Server 5xx on the main frame gets the branded page. 4xx passes
            // through: those are real app responses (e.g. a removed page),
            // and retrying them would just loop on the same error.
            if (request != null && request.isForMainFrame()
                    && errorResponse != null && errorResponse.getStatusCode() >= 500) {
                showErrorPage(view, request.getUrl().toString());
            } else {
                super.onReceivedHttpError(view, request, errorResponse);
            }
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            // Fail closed (never bypass certificate errors — Play policy),
            // but show the branded page instead of the system interstitial
            // that exposes the URL.
            handler.cancel();
            showErrorPage(view, error != null ? error.getUrl() : null);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            // A successful load clears the retry target — a later unrelated
            // failure must never retry a stale URL.
            // loadDataWithBaseURL reports the BASE url, not the error page, so the
            // old file:// sentinel no longer identifies our own page. Compare on
            // the base we pass instead.
            if (url != null && !ERROR_BASE.equals(url)) {
                lastFailedUrl = null;
            }
            // The insets listener injects --safe-area-inset-* into whatever
            // document exists when insets arrive — before first load that
            // is a blank page, and navigation wipes it. Re-request insets
            // now the real document is in, so the vars land on it.
            try {
                ViewCompat.requestApplyInsets(view.getRootView());
            } catch (Throwable ignored) {}
        }

        /** Show the branded offline page. Never records the page itself as
         *  a retry target (that would loop Try-again on the error page). */
        private void showErrorPage(WebView view, String failingUrl) {
            if (failingUrl != null && !failingUrl.equals(ERROR_PAGE) && !failingUrl.equals(ERROR_BASE)) {
                lastFailedUrl = failingUrl;
            }

            // Loaded as DATA, not as file:///android_asset/error.html.
            //
            // Android 11 (API 30) changed the default of setAllowFileAccess to
            // false, so loading anything from file:// inside a Capacitor WebView
            // is refused on a modern phone. That is why some listeners saw
            // Android's own "Webpage not available" screen instead of ours: the
            // error handler fired, then its own error page was blocked.
            //
            // loadDataWithBaseURL needs no permission, works on every API level,
            // and an https base URL keeps the origin sane for anything the page
            // references.
            String html = readAsset(appContext, "error.html");
            if (html != null) {
                view.loadDataWithBaseURL("https://www.wesuplus.com/", html, "text/html", "UTF-8", null);
            } else {
                // The asset is missing entirely — fall back rather than show a
                // blank screen, and let the default page appear.
                view.loadUrl(ERROR_PAGE);
            }
        }

        /**
         * Read a file from the APK's assets, or null if it is absent.
         *
         * Static because WesuWebViewClient is static, and getAssets() is an
         * Activity method — so the context is passed in. The first attempt called
         * getAssets() directly and failed to compile for exactly that reason.
         */
        private String readAsset(android.content.Context ctx, String name) {
            try {
                if (ctx == null) return null;
                java.io.InputStream in = ctx.getApplicationContext().getAssets().open(name);
                try {
                    java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    return out.toString("UTF-8");
                } finally {
                    in.close();
                }
            } catch (Exception ignored) {
                return null;
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (request != null && isRetryRequest(request.getUrl())) {
                retry(view);
                return true;
            }
            return super.shouldOverrideUrlLoading(view, request);
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            if (isRetryRequest(url != null ? Uri.parse(url) : null)) {
                retry(view);
                return true;
            }
            return super.shouldOverrideUrlLoading(view, url);
        }

        private boolean isRetryRequest(Uri uri) {
            return uri != null
                    && RETRY_SCHEME.equals(uri.getScheme())
                    && "retry".equals(uri.getHost());
        }

        private void retry(WebView view) {
            if (lastFailedUrl != null) {
                view.loadUrl(lastFailedUrl);
            } else {
                view.reload();
            }
        }
    }
}
