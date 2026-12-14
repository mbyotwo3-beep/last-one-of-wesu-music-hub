import { useEffect, useState } from "react";

export type Platform = "web" | "native";

/**
 * Returns 'native' when running inside the Capacitor Android/iOS wrapper,
 * 'web' otherwise. The shared responsive pages use this for platform-specific
 * integrations rather than maintaining separate feature implementations.
 */
export function usePlatform(): Platform {
  // Synchronous detection, same pattern as useIsMobile below: the WebView
  // flip after mount used to cost a full wasted audio-resolve chain on
  // every cold start (the restored track resolved through the HTML engine,
  // then again through native once the platform state caught up).
  const [platform, setPlatform] = useState<Platform>(() => {
    if (typeof window === "undefined") return "web";
    // Capacitor injects window.Capacitor when running inside the native shell.
    const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
    return w.Capacitor?.isNativePlatform?.() ? "native" : "web";
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (platform === "native") return;
    // Late injection fallback (defensive; isNativePlatform is available at
    // first render on every Capacitor version we ship).
    const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
    if (w.Capacitor?.isNativePlatform?.()) {
      setPlatform("native");
    }
  }, [platform]);

  return platform;
}

export function useIsNative() {
  return usePlatform() === "native";
}

/**
 * True only inside the iOS Capacitor shell.
 *
 * Used for iOS-native polish only (safe areas, status bar, typography).
 * Purchases via Lenco stay available in-app on every platform.
 */
export function isIOSNative(): boolean {
  try {
    if (typeof window === "undefined") return false;
    const w = window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
    };
    return !!w.Capacitor?.isNativePlatform?.() && w.Capacitor?.getPlatform?.() === "ios";
  } catch {
    return false;
  }
}

export function useIsIOSNative(): boolean {
  const [v] = useState<boolean>(() => isIOSNative());
  return v;
}

/**
 * Detects if the user is on a mobile device (browser or native).
 * Uses user agent and screen width detection.
 */
export function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(() => {
    // Check synchronously during initialization to avoid hydration mismatch
    if (typeof window === "undefined") return false;
    const userAgent = navigator.userAgent || navigator.vendor || (window as any).opera;
    const mobileRegex = /android|ipad|iphone|ipod|windows phone|iemobile|blackberry|mobile/i;
    const isMobileUA = mobileRegex.test(userAgent);
    const isSmallScreen = window.innerWidth > 0 && window.innerWidth < 768;
    return isMobileUA || isSmallScreen;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;

    const checkMobile = () => {
      const userAgent = navigator.userAgent || navigator.vendor || (window as any).opera;
      const mobileRegex = /android|ipad|iphone|ipod|windows phone|iemobile|blackberry|mobile/i;
      const isMobileUA = mobileRegex.test(userAgent);
      const isSmallScreen = window.innerWidth > 0 && window.innerWidth < 768;
      setIsMobile(isMobileUA || isSmallScreen);
    };

    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  return isMobile;
}
