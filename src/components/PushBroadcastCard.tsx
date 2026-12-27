import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Megaphone } from "lucide-react";
import { toast } from "sonner";
import { getPushAudience, sendPushBroadcast } from "@/lib/push.functions";
import { PUSH_LIMITS } from "@/lib/push-config";

/**
 * Staff broadcast composer (superadmin overview). Sends one push to every
 * subscribed device via sendPushBroadcast — the server re-checks staff
 * role, validates the payload, prunes dead subscriptions, and audit-logs
 * the send. The result counts are shown verbatim, including the gated
 * state when VAPID_PRIVATE_KEY is not set on the server yet and native
 * devices skipped until Firebase is configured.
 */
export function PushBroadcastCard() {
  const audience = useServerFn(getPushAudience);
  const broadcast = useServerFn(sendPushBroadcast);
  const [counts, setCounts] = useState<{ webpush: number; fcm: number; apns: number } | null>(
    null,
  );
  const [vapidConfigured, setVapidConfigured] = useState<boolean | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("/new-music");
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    audience()
      .then((r) => {
        if (cancelled) return;
        setCounts(r.counts);
        setVapidConfigured(r.vapidConfigured);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function send() {
    if (busy) return;
    if (!title.trim() || !body.trim()) {
      toast.error("Title and message are both required");
      return;
    }
    if (
      !window.confirm(
        `Send this notification to ${counts ? counts.webpush + counts.fcm + counts.apns : "all"} subscribed device(s)?`,
      )
    )
      return;
    setBusy(true);
    setLastResult(null);
    try {
      const r = await broadcast({ data: { title, body, url } });
      const summary = r.gated
        ? `Not sent: VAPID_PRIVATE_KEY is not set on the server yet (audience ${r.audience}). See PUSH_NOTIFICATIONS.md.`
        : `Sent to ${r.sent} device(s); ${r.failed} failed, ${r.pruned} dead subscription(s) pruned, ${r.skippedNative} native device(s) skipped (Firebase pending).`;
      setLastResult(summary);
      toast[r.gated ? "error" : "success"](summary);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Broadcast failed");
    } finally {
      setBusy(false);
    }
  }

  const inputClass =
    "w-full rounded-xl border border-border bg-secondary/50 px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary/50";

  return (
    <div className="bg-card border border-border rounded-2xl p-6 space-y-4 shadow-sm">
      <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
        <Megaphone className="size-4" /> Push notification broadcast
      </h2>
      <p className="text-sm text-muted-foreground">
        {counts
          ? `${counts.webpush} web, ${counts.fcm} Android, ${counts.apns} iOS device(s) subscribed.`
          : "Loading audience…"}{" "}
        {vapidConfigured === false &&
          "Web push is gated until VAPID_PRIVATE_KEY is set on the server."}
      </p>
      <input
        className={inputClass}
        placeholder={`Title (max ${PUSH_LIMITS.title} chars)`}
        maxLength={PUSH_LIMITS.title}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className={inputClass}
        placeholder={`Message (max ${PUSH_LIMITS.body} chars)`}
        maxLength={PUSH_LIMITS.body}
        rows={3}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <input
        className={inputClass}
        placeholder="Opens (same-site path, e.g. /new-music)"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <button
        onClick={send}
        disabled={busy}
        className="flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-50"
      >
        <Megaphone className="size-4" />
        {busy ? "Sending…" : "Send to all subscribed devices"}
      </button>
      {lastResult && <p className="text-sm text-muted-foreground">{lastResult}</p>}
    </div>
  );
}
