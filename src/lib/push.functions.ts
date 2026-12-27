import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isStaffUser } from "./roles";
import {
  VAPID_PUBLIC_KEY,
  validatePushPayload,
  type PushKind,
} from "./push-config";

/**
 * Push subscription management + staff broadcast.
 *
 * Identity always comes from the verified token (requireSupabaseAuth),
 * never from a caller-supplied user id. Writes go through the service-role
 * client with explicit user_id scoping for one reason: a shared device
 * that signs in as a different listener re-registers the SAME endpoint,
 * and RLS (correctly) forbids updating another user's row — the endpoint
 * must be re-claimed by its new owner or notifications would keep going
 * to the previous account's row. Possession of the endpoint + an
 * authenticated session is the claim proof; deletes stay scoped to the
 * caller's own rows.
 *
 * `push_subscriptions` is not in the generated Database types until the
 * migration is applied live and types are regenerated, hence the casts.
 */

type SaveInput = {
  kind: PushKind;
  endpoint: string;
  p256dh?: string | null;
  auth?: string | null;
  userAgent?: string | null;
};

function validateSubscription(input: SaveInput): Required<Omit<SaveInput, "userAgent">> & {
  userAgent: string | null;
} {
  const kind = input.kind;
  if (kind !== "webpush" && kind !== "fcm" && kind !== "apns")
    throw new Error("Unknown push subscription kind");
  const endpoint = typeof input.endpoint === "string" ? input.endpoint.trim() : "";
  if (endpoint.length < 8 || endpoint.length > 2048)
    throw new Error("Push endpoint is missing or too long");
  if (kind === "webpush") {
    // Push-service endpoints are always https URLs.
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      throw new Error("Web push endpoint is not a valid URL");
    }
    if (url.protocol !== "https:") throw new Error("Web push endpoint must be https");
    const p256dh = typeof input.p256dh === "string" ? input.p256dh.trim() : "";
    const auth = typeof input.auth === "string" ? input.auth.trim() : "";
    // 65-byte point = 87 base64url chars; 16-byte secret = 22 chars.
    if (!/^[A-Za-z0-9_-]{80,100}$/.test(p256dh)) throw new Error("Invalid p256dh key");
    if (!/^[A-Za-z0-9_-]{16,32}$/.test(auth)) throw new Error("Invalid auth secret");
    return { kind, endpoint, p256dh, auth, userAgent: input.userAgent?.slice(0, 300) ?? null };
  }
  // Native registration tokens are opaque; bound the shape loosely.
  if (!/^[A-Za-z0-9_:\-.]{8,2048}$/.test(endpoint)) throw new Error("Invalid device token");
  return { kind, endpoint, p256dh: null, auth: null, userAgent: input.userAgent?.slice(0, 300) ?? null };
}

export const savePushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: SaveInput) => d)
  .handler(async ({ context, data }) => {
    const sub = validateSubscription(data);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as any).from("push_subscriptions").upsert(
      {
        user_id: context.userId,
        kind: sub.kind,
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        user_agent: sub.userAgent,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "endpoint" },
    );
    if (error) throw new Error(error.message);
    return { saved: true as const, kind: sub.kind };
  });

export const deletePushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { endpoint: string }) => d)
  .handler(async ({ context, data }) => {
    const endpoint = typeof data.endpoint === "string" ? data.endpoint.trim() : "";
    if (!endpoint) throw new Error("Endpoint is required");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as any)
      .from("push_subscriptions")
      .delete()
      .eq("endpoint", endpoint)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { deleted: true as const };
  });

/** Staff-only: how many devices a broadcast would reach, per kind. */
export const getPushAudience = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!(await isStaffUser(context.supabase, context.userId))) throw new Error("Forbidden");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { vapidKeysFromEnv } = await import("./web-push.server");
    const counts: Record<PushKind, number> = { webpush: 0, fcm: 0, apns: 0 };
    for (const kind of Object.keys(counts) as PushKind[]) {
      const { count, error } = await (supabaseAdmin as any)
        .from("push_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("kind", kind);
      if (error) throw new Error(error.message);
      counts[kind] = count ?? 0;
    }
    return { counts, vapidConfigured: vapidKeysFromEnv(VAPID_PUBLIC_KEY) !== null };
  });

export interface PushBroadcastResult {
  /** True when VAPID_PRIVATE_KEY is not set on the server yet: nothing sent. */
  gated: boolean;
  audience: number;
  sent: number;
  failed: number;
  /** Subscriptions the push service reported gone (404/410), now deleted. */
  pruned: number;
  /** Native (FCM/APNs) rows skipped: no FCM service account configured yet. */
  skippedNative: number;
}

/**
 * Staff-only broadcast to every subscribed device.
 *
 * Web Push delivers now (once VAPID_PRIVATE_KEY is set). Native rows are
 * counted and skipped until the Firebase project exists (google-services
 * .json in the Android app + an FCM service-account secret server-side) —
 * see PUSH_NOTIFICATIONS.md. Skipping is reported, never silent.
 */
export const sendPushBroadcast = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { title: string; body: string; url?: string; tag?: string }) => d)
  .handler(async ({ context, data }): Promise<PushBroadcastResult> => {
    if (!(await isStaffUser(context.supabase, context.userId))) throw new Error("Forbidden");
    const payload = validatePushPayload(data);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sendWebPush, vapidKeysFromEnv } = await import("./web-push.server");

    const { data: rows, error } = await (supabaseAdmin as any)
      .from("push_subscriptions")
      .select("id,kind,endpoint,p256dh,auth")
      .limit(5000);
    if (error) throw new Error(error.message);
    const subs = (rows ?? []) as Array<{
      id: string;
      kind: PushKind;
      endpoint: string;
      p256dh: string | null;
      auth: string | null;
    }>;
    const webSubs = subs.filter((s) => s.kind === "webpush" && s.p256dh && s.auth);
    const skippedNative = subs.length - webSubs.length;

    const keys = vapidKeysFromEnv(VAPID_PUBLIC_KEY);
    if (!keys) {
      return {
        gated: true,
        audience: subs.length,
        sent: 0,
        failed: 0,
        pruned: 0,
        skippedNative,
      };
    }

    let sent = 0;
    let failed = 0;
    const goneIds: string[] = [];
    const BATCH = 25;
    for (let i = 0; i < webSubs.length; i += BATCH) {
      const results = await Promise.all(
        webSubs.slice(i, i + BATCH).map(async (sub) => ({
          sub,
          result: await sendWebPush(
            { endpoint: sub.endpoint, p256dh: sub.p256dh!, auth: sub.auth! },
            payload,
            keys,
          ),
        })),
      );
      for (const { sub, result } of results) {
        if (result.status === "sent") sent++;
        else if (result.status === "gone") goneIds.push(sub.id);
        else failed++;
      }
    }
    if (goneIds.length > 0) {
      await (supabaseAdmin as any).from("push_subscriptions").delete().in("id", goneIds);
    }

    // Best-effort audit, same table the admin functions write to.
    try {
      await (supabaseAdmin as any).from("audit_log").insert({
        actor_id: context.userId,
        action: "push_broadcast",
        target_type: "push_subscriptions",
        meta: { title: payload.title, url: payload.url, sent, failed, pruned: goneIds.length, skippedNative },
      });
    } catch {
      /* audit must never fail a delivered broadcast */
    }

    return {
      gated: false,
      audience: subs.length,
      sent,
      failed,
      pruned: goneIds.length,
      skippedNative,
    };
  });
