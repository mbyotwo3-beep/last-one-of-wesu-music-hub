import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Wesu+ Capacitor configuration.
 *
 * Splash & status bar are branded with the warm-cream light theme
 * (background #fbf7ee) and the deep-blue brand accent (#0c3c93) that
 * match the web `manifest.webmanifest` theme_color. Replace the drawable
 * resources under `android/app/src/main/res/drawable/` with the Wesu
 * mark (public/favicon.png) after running `npx cap add android`.
 */
const config: CapacitorConfig = {
  appId: "com.wesu.music",
  appName: "Wesu+",
  webDir: "dist",
  server: {
    // The APK is a native shell around the production site (this is an SSR
    // app, so there is no static index.html to bundle — the WebView loads
    // the live deployment, while audio/filesystem/splash/deep-links run
    // natively on device).
    url: "https://www.wesuplus.com/",
    // For live-reload during development, point url at your dev server
    // ('http://10.0.2.2:3000' for the emulator) instead.
    // cleartext: true,
    androidScheme: "https",
  },
  android: {
    backgroundColor: "#fbf7ee",
  },
  ios: {
    backgroundColor: "#fbf7ee",
  },
  plugins: {
    // Our streams are progressive MP3 files, never HLS — keep the
    // media3-exoplayer-hls extension out (~4MB APK saving for low-end).
    NativeAudio: {
      hls: false,
    },
    // No SplashScreen block: @capacitor/splash-screen is not installed, so
    // the config was inert. The splash is native — Android
    // Theme.SplashScreen (styles.xml + splash.xml), iOS LaunchScreen
    // storyboard — and hides on first frame. If the plugin is ever
    // installed, re-add its config then; do not carry dead config that
    // looks like it controls the splash when it does not.
    // Push: show banner + badge + sound for foreground notifications.
    // Registration itself is user-initiated from the profile page
    // (src/lib/push-client.ts via the runtime bridge) — never at launch.
    // Android delivery needs google-services.json (Firebase); iOS needs
    // the APNs capability + key. See PUSH_NOTIFICATIONS.md.
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
    StatusBar: {
      backgroundColor: "#fbf7ee",
      style: "LIGHT",
      // Edge-to-edge from first frame; CSS safe-area is the single count
      // (see MainActivity.installSingleCountInsets). overlay:false here
      // or in StatusBarInit reintroduces the double top/bottom strips.
      overlaysWebView: true,
    },
    SystemBars: {
      insetsHandling: "css",
      // The site's viewport meta is viewport-fit=cover; telling the
      // plugin up front avoids a first-frame layout shift while it
      // probes the meta tag.
      initialViewportFitValueHint: "cover",
    },
  },
};

export default config;
