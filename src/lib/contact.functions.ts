import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isStaffUser } from "@/lib/roles";

/**
 * Contact/support inbox owned by superadmin + admin users.
 * Visitors submit from /contact (signed-in senders are tied to their
 * account, so replies go to the email used for the account). Admins
 * reply from the admin panel: the reply is stored, addressed to that
 * account email, and cc'd to / reply-to support@wesuplus.com.
 */

export const SUPPORT_EMAIL = "support@wesuplus.com";

export interface SupportMessageInput {
  name: string;
  email: string;
  subject?: string;
  message: string;
  /** Session token when signed in — server resolves the account email. */
  accessToken?: string;
}

export function validateSupportMessage(input: {
  name?: string;
  email?: string;
  subject?: string | null;
  message?: string;
}): string | null {
  const name = (input.name ?? "").trim();
  const email = (input.email ?? "").trim();
  const message = (input.message ?? "").trim();
  const subject = (input.subject ?? "").trim();
  if (!name) return "Please tell us your name";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Enter a valid email address";
  if (!message) return "Please write your message";
  if (message.length > 5000) return "Message is too long (max 5000 characters)";
  if (subject.length > 120) return "Subject is too long (max 120 characters)";
  return null;
}

export function validateSupportReply(body?: string): string | null {
  const text = (body ?? "").trim();
  if (!text) return "Please write a reply";
  if (text.length > 5000) return "Reply is too long (max 5000 characters)";
  return null;
}

/** Account email wins over the typed email when the sender has an account. */
export function supportReplyRecipient(msg: {
  email: string;
  account_email?: string | null;
}): string {
  return (msg.account_email || msg.email).trim().toLowerCase();
}

export function supportReplySubject(subject?: string | null): string {
  const s = (subject ?? "").trim();
  if (!s) return "Re: Your Wesu+ support message";
  return /^re:/i.test(s) ? s : `Re: ${s}`;
}

/** Fallback delivery when no mail provider key is configured: the admin's
 *  own mail client sends to the account email, cc support@wesuplus.com. */
export function buildSupportReplyMailto(input: {
  to: string;
  subject?: string | null;
  body: string;
  originalMessage?: string;
}): string {
  const params = new URLSearchParams({
    cc: SUPPORT_EMAIL,
    subject: supportReplySubject(input.subject),
    body: input.originalMessage
      ? `${input.body.trim()}\n\n— Wesu+ Support (${SUPPORT_EMAIL})\n\n--- Your message ---\n${input.originalMessage}`
      : `${input.body.trim()}\n\n— Wesu+ Support (${SUPPORT_EMAIL})`,
  });
  return `mailto:${input.to}?${params.toString()}`;
}

export const submitSupportMessage = createServerFn({ method: "POST" })
  .validator((d: SupportMessageInput) => d)
  .handler(async ({ data }) => {
    const problem = validateSupportMessage(data);
    if (problem) throw new Error(problem);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let userId: string | null = null;
    let email = data.email.trim().toLowerCase();
    if (data.accessToken) {
      const { data: auth } = await supabaseAdmin.auth.getUser(data.accessToken);
      if (auth?.user) {
        userId = auth.user.id;
        // Reply must go to the email used for the account.
        if (auth.user.email) email = auth.user.email.toLowerCase();
      }
    }
    const { error } = await supabaseAdmin.from("support_messages").insert({
      name: data.name.trim(),
      email,
      user_id: userId,
      subject: (data.subject ?? "").trim() || null,
      message: data.message.trim(),
      status: "open",
    } as any);
    if (error) throw new Error(error.message);
    return { ok: true, email };
  });

export const listSupportMessages = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!(await isStaffUser(context.supabase, context.userId))) {
      throw new Error("Forbidden");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("support_messages")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    const rows: any[] = data ?? [];
    // Resolve account emails + previous replies for the admin panel.
    const { data: replies } = await supabaseAdmin
      .from("support_replies" as any)
      .select("*")
      .order("created_at", { ascending: true })
      .limit(1000);
    const byMessage = new Map<string, any[]>();
    for (const r of (replies ?? []) as any[]) {
      byMessage.set(r.message_id, [...(byMessage.get(r.message_id) ?? []), r]);
    }
    for (const row of rows) {
      row.replies = byMessage.get(row.id) ?? [];
      row.account_email = null;
      if (row.user_id) {
        const { data: auth } = await supabaseAdmin.auth.admin.getUserById(row.user_id);
        row.account_email = auth?.user?.email ?? null;
      }
    }
    return rows;
  });

export const replySupportMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { id: string; body: string }) => d)
  .handler(async ({ context, data }) => {
    if (!(await isStaffUser(context.supabase, context.userId))) {
      throw new Error("Forbidden");
    }
    const problem = validateSupportReply(data.body);
    if (problem) throw new Error(problem);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: msg, error: msgErr } = await supabaseAdmin
      .from("support_messages")
      .select("*")
      .eq("id", data.id)
      .single();
    if (msgErr || !msg) throw new Error("Support message not found");
    let accountEmail: string | null = null;
    if ((msg as any).user_id) {
      const { data: auth } = await supabaseAdmin.auth.admin.getUserById((msg as any).user_id);
      accountEmail = auth?.user?.email ?? null;
    }
    const to = supportReplyRecipient({ email: (msg as any).email, account_email: accountEmail });
    const body = data.body.trim();

    // Send by email when a provider key is configured; otherwise the
    // admin UI opens a pre-addressed mailto (to account email, cc support).
    let emailStatus = "mailto_pending";
    const resendKey = process.env.RESEND_API_KEY || process.env.SUPPORT_SMTP_PASS;
    if (resendKey) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: process.env.SUPPORT_FROM_EMAIL || `Wesu+ Support <${SUPPORT_EMAIL}>`,
          to: [to],
          cc: [SUPPORT_EMAIL],
          reply_to: SUPPORT_EMAIL,
          subject: supportReplySubject((msg as any).subject),
          text: `${body}\n\n— Wesu+ Support (${SUPPORT_EMAIL})\n\n--- Your message ---\n${(msg as any).message}`,
        }),
      });
      emailStatus = res.ok ? "sent" : "send_failed";
    }

    const { error } = await supabaseAdmin.from("support_replies" as any).insert({
      message_id: data.id,
      body,
      sent_to: to,
      cc: SUPPORT_EMAIL,
      reply_to: SUPPORT_EMAIL,
      email_status: emailStatus,
      created_by: context.userId,
    } as any);
    if (error) throw new Error(error.message);
    return {
      ok: true,
      to,
      cc: SUPPORT_EMAIL,
      replyTo: SUPPORT_EMAIL,
      emailStatus,
      mailto:
        emailStatus === "sent"
          ? null
          : buildSupportReplyMailto({
              to,
              subject: (msg as any).subject,
              body,
              originalMessage: (msg as any).message,
            }),
    };
  });

/** The signed-in user's own support queries with admin replies shown on
 *  each ticket. Matches by account id, or by account email for tickets
 *  sent before sign-in capture existed. */
export const listMySupportMessages = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: auth } = await supabaseAdmin.auth.admin.getUserById(context.userId);
    const accountEmail = auth?.user?.email?.toLowerCase() ?? null;
    const { data, error } = await supabaseAdmin
      .from("support_messages")
      .select("*")
      .or(
        accountEmail
          ? `user_id.eq.${context.userId},email.eq.${accountEmail}`
          : `user_id.eq.${context.userId}`,
      )
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    const rows: any[] = data ?? [];
    if (rows.length) {
      const { data: replies } = await supabaseAdmin
        .from("support_replies" as any)
        .select("*")
        .in("message_id", rows.map((r) => r.id))
        .order("created_at", { ascending: true });
      const byMessage = new Map<string, any[]>();
      for (const r of (replies ?? []) as any[]) {
        byMessage.set(r.message_id, [...(byMessage.get(r.message_id) ?? []), r]);
      }
      for (const row of rows) row.replies = byMessage.get(row.id) ?? [];
    }
    return rows;
  });

export const resolveSupportMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { id: string }) => d)
  .handler(async ({ context, data }) => {
    if (!(await isStaffUser(context.supabase, context.userId))) {
      throw new Error("Forbidden");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("support_messages")
      .update({
        status: "resolved",
        resolved_at: new Date().toISOString(),
        resolved_by: context.userId,
      } as any)
      .eq("id", data.id)
      .eq("status", "open");
    if (error) throw new Error(error.message);
    return { ok: true };
  });
