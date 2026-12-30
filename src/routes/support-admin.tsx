import { createFileRoute } from "@tanstack/react-router";
import { NOINDEX_META } from "@/lib/seo";
import { routeErrorComponent } from "@/components/RouteError";
import { RoleGate } from "@/components/RoleGate";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import {
  listSupportMessages,
  resolveSupportMessage,
  replySupportMessage,
  SUPPORT_EMAIL,
} from "@/lib/contact.functions";

export const Route = createFileRoute("/support-admin")({
  head: () => ({ meta: [NOINDEX_META, { title: "Support Admin — Wesu+" }] }),
  component: () => (
    <RoleGate require="admin">
      <SupportAdminPage />
    </RoleGate>
  ),
  errorComponent: routeErrorComponent(),
  notFoundComponent: () => <div className="p-12 text-center">Not found</div>,
});

/** Admin replies: shown on the user's ticket query (/contact) and emailed
 *  to the email used for their account, cc/reply-to support@wesuplus.com. */
function SupportAdminPage() {
  const qc = useQueryClient();
  const listFn = useServerFn(listSupportMessages);
  const resolveFn = useServerFn(resolveSupportMessage);
  const replyFn = useServerFn(replySupportMessage);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const { data, isLoading, error } = useQuery({
    queryKey: ["support-messages"],
    queryFn: () => listFn(),
    retry: 1,
  });

  const replyM = useMutation({
    mutationFn: (v: { id: string; body: string }) => replyFn({ data: v }),
    onSuccess: (r: any, v) => {
      qc.invalidateQueries({ queryKey: ["support-messages"] });
      setDrafts((d) => ({ ...d, [v.id]: "" }));
      if (r.emailStatus === "sent") {
        toast.success(`Reply sent to ${r.to} (cc ${r.cc}) and shown on their ticket.`);
      } else {
        toast.success(`Reply saved on ticket — opening mail app to send to ${r.to} (cc ${r.cc}).`);
        if (r.mailto) window.location.href = r.mailto;
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const resolveM = useMutation({
    mutationFn: (id: string) => resolveFn({ data: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["support-messages"] });
      toast.success("Marked as resolved.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) return <div className="p-12 text-muted-foreground">Loading messages…</div>;
  if (error) return <div className="p-12 text-destructive">Could not load support messages. Please retry.</div>;

  const rows: any[] = data ?? [];
  const visible = filter === "open" ? rows.filter((r) => r.status === "open") : rows;

  return (
    <div className="min-h-screen pb-24">
      <div className="max-w-4xl mx-auto px-6 py-12 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold">Support inbox</h1>
            <p className="text-sm text-muted-foreground">
              Reply shows on their ticket query and is emailed to the email used for their
              account, cc {SUPPORT_EMAIL}.
            </p>
          </div>
          <div className="flex gap-2">
            {(["open", "all"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`text-xs px-3 py-1.5 rounded-full capitalize ${
                  filter === f
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-muted-foreground"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="bg-card border border-border rounded-2xl p-10 text-center text-muted-foreground">
            {filter === "open" ? "Inbox zero — nothing waiting." : "No messages yet."}
          </div>
        ) : (
          <div className="space-y-3">
            {visible.map((msg) => (
              <div key={msg.id} className="bg-card border border-border rounded-2xl p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {msg.subject || "No subject"}{" "}
                      <span className="ml-1 text-[11px] uppercase tracking-wide px-2 py-0.5 rounded-full bg-secondary text-muted-foreground">
                        {msg.status}
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {msg.name} · account: {msg.account_email || msg.email} ·{" "}
                      {new Date(msg.created_at).toLocaleString()}
                    </p>
                  </div>
                  {msg.status === "open" && (
                    <button
                      onClick={() => resolveM.mutate(msg.id)}
                      disabled={resolveM.isPending}
                      className="text-xs px-3 py-1.5 rounded-full bg-primary/15 text-primary hover:bg-primary/25 disabled:opacity-50 shrink-0"
                    >
                      Mark resolved
                    </button>
                  )}
                </div>
                <p className="mt-3 text-sm whitespace-pre-wrap">{msg.message}</p>
                {(msg.replies ?? []).map((r: any) => (
                  <div key={r.id} className="mt-3 rounded-xl bg-primary/5 border border-primary/15 p-3">
                    <p className="text-[11px] text-muted-foreground">
                      Admin reply → {r.sent_to} · cc {r.cc} · reply-to {r.reply_to} ·{" "}
                      {r.email_status} · {new Date(r.created_at).toLocaleString()}
                    </p>
                    <p className="mt-1 text-sm whitespace-pre-wrap">{r.body}</p>
                  </div>
                ))}
                <div className="mt-3 space-y-2">
                  <textarea
                    rows={3}
                    value={drafts[msg.id] ?? ""}
                    onChange={(e) => setDrafts((d) => ({ ...d, [msg.id]: e.target.value }))}
                    placeholder={`Reply to ${msg.account_email || msg.email} (cc ${SUPPORT_EMAIL})…`}
                    className="w-full bg-secondary/50 border border-white/10 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary/50 text-foreground resize-none"
                  />
                  <button
                    onClick={() => replyM.mutate({ id: msg.id, body: drafts[msg.id] ?? "" })}
                    disabled={replyM.isPending || !(drafts[msg.id] ?? "").trim()}
                    className="text-xs px-3 py-1.5 rounded-full bg-primary text-obsidian font-semibold hover:brightness-110 disabled:opacity-50"
                  >
                    {replyM.isPending
                      ? "Sending…"
                      : `Send reply to ${msg.account_email || msg.email}`}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
