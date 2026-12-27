import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Bell, BellOff, BellRing } from "lucide-react";
import { toast } from "sonner";
import { deletePushSubscription, savePushSubscription } from "@/lib/push.functions";
import {
  getPushState,
  subscribeToPush,
  syncWebPushSubscription,
  unsubscribeFromPush,
  type PushState,
} from "@/lib/push-client";

/**
 * "Notifications on this device" card (profile page).
 *
 * Honest states only: unsupported browsers and the not-yet-Firebase native
 * build say why instead of showing a toggle that does nothing. Turning it
 * on asks the browser/OS permission, subscribes, and stores the
 * subscription against the signed-in listener; turning it off removes
 * both the device subscription and the server row.
 */
export function PushNotificationsCard() {
  const save = useServerFn(savePushSubscription);
  const remove = useServerFn(deletePushSubscription);
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  const api = { save, remove };

  useEffect(() => {
    let cancelled = false;
    getPushState()
      .then(async (s) => {
        if (cancelled) return;
        setState(s);
        // Bind an existing subscription to this account (shared device /
        // rotated endpoint) without prompting again.
        if (s.channel === "web" && s.subscribed) {
          await syncWebPushSubscription(api).catch(() => undefined);
        }
      })
      .catch(() => {
        if (!cancelled)
          setState({ channel: "none", permission: "unsupported", subscribed: false });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = useCallback(async () => {
    if (!state || busy) return;
    setBusy(true);
    try {
      if (state.subscribed) {
        setState(await unsubscribeFromPush(api));
        toast.success("Notifications off on this device");
      } else {
        setState(await subscribeToPush(api));
        toast.success("Notifications on — we'll only send what matters");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not change notifications");
      setState(await getPushState().catch(() => state));
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, busy]);

  if (!state) return null;

  return (
    <div className="bg-card border border-border rounded-2xl p-6 space-y-4 shadow-sm">
      <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">
        Notifications
      </h2>
      <div className="flex items-start gap-3">
        {state.subscribed ? (
          <BellRing className="size-5 text-primary mt-0.5 shrink-0" />
        ) : (
          <Bell className="size-5 text-muted-foreground mt-0.5 shrink-0" />
        )}
        <div className="flex-1 text-sm space-y-1">
          <p className="font-semibold text-foreground">
            {state.channel === "none"
              ? "Not available on this device"
              : state.subscribed
                ? "On for this device"
                : "Off for this device"}
          </p>
          <p className="text-muted-foreground">
            {state.channel === "none"
              ? (state.unsupportedReason ??
                "This device can't receive push notifications.")
              : state.permission === "denied"
                ? "Notifications are blocked for Wesu+ in your browser or phone settings. Allow them there, then turn this on."
                : "Get a notification when new music drops and for important Wesu+ news. No spam, and you can turn it off here any time."}
          </p>
        </div>
      </div>
      {state.channel !== "none" && (
        <button
          onClick={toggle}
          disabled={busy || state.permission === "denied"}
          className="flex items-center justify-center gap-2 w-full sm:w-auto px-6 py-3 rounded-xl border border-primary/40 text-primary font-semibold text-sm hover:bg-primary/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {state.subscribed ? <BellOff className="size-4" /> : <Bell className="size-4" />}
          {busy
            ? "Working…"
            : state.subscribed
              ? "Turn off on this device"
              : "Turn on notifications"}
        </button>
      )}
    </div>
  );
}
