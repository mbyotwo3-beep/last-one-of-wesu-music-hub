import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isStaffUser } from "./roles";
import {
  validateReport,
  isMissingModerationTable,
  MODERATION_UNAVAILABLE_MESSAGE,
  type ReportTargetType,
} from "./moderation-utils";

/**
 * Report / block / moderation queue (Play + Apple UGC compliance).
 *
 * Identity always comes from the verified token. Inserts run as the
 * caller so RLS (reporter/blocker = auth.uid()) is the real gate; staff
 * reads/actions re-check the staff role server-side and only then use
 * the service role for cross-user work (takedown, ban).
 *
 * If the migration has not been applied to the live DB yet, every
 * function degrades to a clear "being switched on" result instead of a
 * raw database error — the UI ships before the tables do.
 */

async function resolveTargetUserId(
  supabase: any,
  targetType: ReportTargetType,
  targetId: string,
): Promise<string | null> {
  if (targetType === "user") return targetId;
  if (targetType === "artist") {
    const { data } = await supabase.from("artists").select("user_id").eq("id", targetId).maybeSingle();
    return data?.user_id ?? null;
  }
  if (targetType === "playlist") {
    const { data } = await supabase.from("playlists").select("user_id").eq("id", targetId).maybeSingle();
    return data?.user_id ?? null;
  }
  const table = targetType === "song" ? "songs" : "albums";
  const { data } = await supabase
    .from(table)
    .select("artist:artists(user_id)")
    .eq("id", targetId)
    .maybeSingle();
  return data?.artist?.user_id ?? null;
}

export const submitReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { target_type: string; target_id: string; reason: string; details?: string }) => d)
  .handler(async ({ context, data }) => {
    const report = validateReport(data);
    if (report.target_type === "user" && report.target_id === context.userId) {
      throw new Error("You cannot report your own account");
    }
    const targetUserId = await resolveTargetUserId(context.supabase, report.target_type, report.target_id);
    const { error } = await context.supabase.from("content_reports").insert({
      reporter_id: context.userId,
      target_type: report.target_type,
      target_id: report.target_id,
      target_user_id: targetUserId,
      reason: report.reason,
      details: report.details,
    });
    if (error) {
      if (isMissingModerationTable(error)) return { ok: false, unavailable: true, message: MODERATION_UNAVAILABLE_MESSAGE };
      // Unique open-report index: a repeat report is a no-op success.
      if (error.code === "23505") return { ok: true, alreadyReported: true };
      throw new Error(error.message);
    }
    return { ok: true };
  });

export const toggleBlock = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { artist_id?: string; user_id?: string }) => d)
  .handler(async ({ context, data }) => {
    if (!data.artist_id && !data.user_id) throw new Error("Choose who to block");
    if (data.user_id === context.userId) throw new Error("You cannot block yourself");

    // Resolve the artist's account too, so the block also covers the
    // person behind the profile.
    let blockedUserId = data.user_id ?? null;
    if (data.artist_id && !blockedUserId) {
      blockedUserId = await resolveTargetUserId(context.supabase, "artist", data.artist_id);
      if (blockedUserId === context.userId) throw new Error("You cannot block yourself");
    }

    let existingQuery = context.supabase
      .from("user_blocks")
      .select("id")
      .eq("blocker_id", context.userId);
    existingQuery = data.artist_id
      ? existingQuery.eq("blocked_artist_id", data.artist_id)
      : existingQuery.eq("blocked_user_id", blockedUserId).is("blocked_artist_id", null);
    const { data: existing, error: readError } = await existingQuery.maybeSingle();
    if (readError) {
      if (isMissingModerationTable(readError))
        return { ok: false, unavailable: true, message: MODERATION_UNAVAILABLE_MESSAGE, blocked: false };
      throw new Error(readError.message);
    }
    if (existing) {
      const { error } = await context.supabase.from("user_blocks").delete().eq("id", existing.id);
      if (error) throw new Error(error.message);
      return { ok: true, blocked: false };
    }
    const { error } = await context.supabase.from("user_blocks").insert({
      blocker_id: context.userId,
      blocked_user_id: blockedUserId,
      blocked_artist_id: data.artist_id ?? null,
    });
    if (error) {
      if (error.code === "23505") return { ok: true, blocked: true };
      throw new Error(error.message);
    }
    return { ok: true, blocked: true };
  });

export const getMyBlocks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("user_blocks")
      .select("id,blocked_user_id,blocked_artist_id,created_at,artist:artists(id,name,avatar_url)")
      .eq("blocker_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) {
      if (isMissingModerationTable(error)) return { unavailable: true, blocks: [] as any[] };
      throw new Error(error.message);
    }
    return { unavailable: false, blocks: (data ?? []) as any[] };
  });

// ---------- Staff moderation queue ----------

async function assertStaff(supabase: any, userId: string) {
  if (!(await isStaffUser(supabase, userId))) throw new Error("Forbidden");
}

export const listReports = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d?: { status?: string }) => d || {})
  .handler(async ({ context, data }) => {
    await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let query = supabaseAdmin
      .from("content_reports")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (data.status && data.status !== "all") query = query.eq("status", data.status);
    const { data: rows, error } = await query;
    if (error) {
      if (isMissingModerationTable(error)) return { unavailable: true, reports: [] as any[] };
      throw new Error(error.message);
    }

    // Attach a human label for each target so the queue is reviewable
    // without opening every row.
    const reports = (rows ?? []) as any[];
    const labelFor = async (r: any): Promise<string> => {
      try {
        if (r.target_type === "song") {
          const { data: s } = await supabaseAdmin.from("songs").select("title,artist:artists(name)").eq("id", r.target_id).maybeSingle();
          return s ? `${s.title} — ${s.artist?.name ?? "unknown artist"}` : "(deleted song)";
        }
        if (r.target_type === "album") {
          const { data: a } = await supabaseAdmin.from("albums").select("title,artist:artists(name)").eq("id", r.target_id).maybeSingle();
          return a ? `${a.title} — ${a.artist?.name ?? "unknown artist"}` : "(deleted album)";
        }
        if (r.target_type === "artist") {
          const { data: a } = await supabaseAdmin.from("artists").select("name,status").eq("id", r.target_id).maybeSingle();
          return a ? `${a.name} (${a.status})` : "(deleted artist)";
        }
        if (r.target_type === "playlist") {
          const { data: p } = await supabaseAdmin.from("playlists").select("name").eq("id", r.target_id).maybeSingle();
          return p ? p.name : "(deleted playlist)";
        }
        const { data: p } = await supabaseAdmin.from("profiles").select("full_name").eq("user_id", r.target_id).maybeSingle();
        return p?.full_name ?? "User account";
      } catch {
        return r.target_id;
      }
    };
    for (const r of reports) r.target_label = await labelFor(r);
    return { unavailable: false, reports };
  });

export const resolveReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { id: string; action: "dismiss" | "remove" | "ban"; note?: string }) => d)
  .handler(async ({ context, data }) => {
    await assertStaff(context.supabase, context.userId);
    if (!["dismiss", "remove", "ban"].includes(data.action)) throw new Error("Unknown action");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: report, error: readError } = await supabaseAdmin
      .from("content_reports")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (readError) {
      if (isMissingModerationTable(readError))
        return { ok: false, unavailable: true, message: MODERATION_UNAVAILABLE_MESSAGE };
      throw new Error(readError.message);
    }
    if (!report) throw new Error("Report not found");

    if (data.action === "remove" || data.action === "ban") {
      if (report.target_type === "song") {
        await supabaseAdmin.from("songs").update({ status: "taken_down" } as any).eq("id", report.target_id);
      } else if (report.target_type === "album") {
        await supabaseAdmin.from("albums").update({ status: "taken_down" } as any).eq("id", report.target_id);
        await supabaseAdmin.from("songs").update({ status: "taken_down" } as any).eq("album_id", report.target_id);
      } else if (report.target_type === "artist") {
        await supabaseAdmin.from("artists").update({ status: "suspended" } as any).eq("id", report.target_id);
      } else if (report.target_type === "playlist") {
        await supabaseAdmin.from("playlists").update({ is_public: false } as any).eq("id", report.target_id);
      }
    }

    if (data.action === "ban") {
      const targetUserId = report.target_user_id ?? (report.target_type === "user" ? report.target_id : null);
      if (!targetUserId) throw new Error("No account is linked to this content, so it cannot be banned");
      if (targetUserId === context.userId) throw new Error("You cannot ban your own account");
      // Suspend any artist profile first so content hides immediately,
      // then ban the auth account (~100 years; reversible by staff).
      await supabaseAdmin.from("artists").update({ status: "suspended" } as any).eq("user_id", targetUserId);
      const { error: banError } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
        ban_duration: "876000h",
      } as any);
      if (banError) throw new Error(banError.message);
    }

    const { error } = await supabaseAdmin
      .from("content_reports")
      .update({
        status: data.action === "dismiss" ? "dismissed" : "actioned",
        resolution_note: data.note?.trim().slice(0, 1000) || null,
        reviewed_by: context.userId,
        reviewed_at: new Date().toISOString(),
      } as any)
      .eq("id", data.id);
    if (error) throw new Error(error.message);

    await supabaseAdmin.from("audit_log").insert({
      actor_id: context.userId,
      action: `report.${data.action}`,
      target_type: report.target_type,
      target_id: report.target_id,
      meta: { report_id: report.id, reason: report.reason },
    });
    return { ok: true };
  });
