import { useCallback, useEffect, useState } from "react";
import { Bell, X } from "lucide-react";
import { useIsNative } from "@/hooks/use-platform";
import {
  arePlaybackNotificationsEnabled,
  openPlaybackNotificationSettings,
} from "@/lib/native-audio";

const DISMISS_KEY = "wesu:notif-nudge-dismissed";

function dismissed(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage?.getItem(DISMISS_KEY) === "1";
  } catch {
    return true;
  }
}

/**
 * Notifications-only nudge. Background playback is held by the mediaPlayback
 * foreground service promoted on Play (Spotify pattern) — Wesu never asks
 * for battery-optimisation exemption. The one setting that still matters
 * is POST_NOTIFICATIONS: without it there is no shade player or lock-screen
 * controls on Android 13+.
 */
export function DeviceSetupNudge() {
  const isNative = useIsNative();
  const [show, setShow] = useState(false);

  const check = useCallback(async () => {
    if (!isNative) return;
    try {
      const notif = await arePlaybackNotificationsEnabled();
      setShow(notif === false && !dismissed());
    } catch {
      /* ignore */
    }
  }, [isNative]);

  useEffect(() => {
    if (!isNative) return;
    void check();
    let remove: (() => void) | undefined;
    (async () => {
      try {
        const { App } = await import("@capacitor/app");
        const handle = await App.addListener("appStateChange", ({ isActive }) => {
          if (isActive) void check();
        });
        remove = () => handle.remove();
      } catch {
        /* ignore */
      }
    })();
    return () => {
      remove?.();
    };
  }, [isNative, check]);

  if (!isNative || !show) return null;

  return (
    <div className="w-full bg-primary/12 border-b border-primary/25 px-4 py-2 text-xs">
      <div className="flex items-center gap-2 font-semibold">
        <Bell className="size-3.5 text-primary shrink-0" />
        <span className="flex-1 text-foreground">
          Turn on notifications for lock-screen &amp; shade controls
        </span>
        <button
          type="button"
          onClick={() => void openPlaybackNotificationSettings()}
          className="px-3 py-1 rounded-full bg-primary text-primary-foreground font-semibold shrink-0"
        >
          Enable
        </button>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => {
            try {
              window.localStorage?.setItem(DISMISS_KEY, "1");
            } catch {
              /* ignore */
            }
            setShow(false);
          }}
          className="p-1 text-muted-foreground hover:text-foreground shrink-0"
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
