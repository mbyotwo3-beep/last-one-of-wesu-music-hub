import { createFileRoute } from "@tanstack/react-router";
import { canonicalLink } from "@/lib/seo";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Mail, MapPin, CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { submitSupportMessage, validateSupportMessage, listMySupportMessages } from "@/lib/contact.functions";
import { useQuery } from "@tanstack/react-query";
import { friendlyError } from "@/lib/friendly-error";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { RouteError as SharedRouteError } from "@/components/RouteError";

export const Route = createFileRoute("/contact")({
  head: () => ({
    links: [canonicalLink("/contact")],
    meta: [
      { title: "Contact & Support — Wesu+" },
      { name: "description", content: "Get in touch with Wesu+ Music Streaming support." },
    ],
  }),
  component: ContactPage,
  // Support is the escalation path when anything else is broken — it must
  // never be the page that itself throws a raw error.
  errorComponent: SharedRouteError,
  notFoundComponent: () => (
    <div className="max-w-lg mx-auto px-6 py-16 text-center">Page not found</div>
  ),
});

function ContactPage() {
  const submitFn = useServerFn(submitSupportMessage);
  const { user } = useAuth();
  const listMineFn = useServerFn(listMySupportMessages);
  const myTicketsQ = useQuery({
    queryKey: ["my-support-tickets", user?.id],
    queryFn: () => listMineFn(),
    enabled: !!user,
    retry: 1,
  });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Signed in: replies go to the email used for the account.
  useEffect(() => {
    if (user?.email) setEmail((prev) => prev || user.email!);
  }, [user?.email]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (sending) return;
    const problem = validateSupportMessage({ name, email, subject, message });
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSending(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      await submitFn({
        data: { name, email, subject, message, accessToken: sess.session?.access_token },
      });
      setSent(true);
      toast.success("Message sent — our team will get back to you by email.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Couldn't send your message";
      setError(msg);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="min-h-screen pb-24">
      <div className="max-w-7xl mx-auto px-6 py-12">
        <div className="grid lg:grid-cols-2 gap-16">
          <div>
            <h1 className="text-4xl font-bold mb-4">Contact & Support</h1>
            <p className="text-muted-foreground mb-12 text-lg">
              Have questions? We are here to help artists and listeners get the most out of Wesu+.
            </p>

            <div className="space-y-6">
              <div className="flex items-start gap-4">
                <div className="size-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                  <Mail className="size-5 text-primary" />
                </div>
                <div>
                  <h3 className="font-semibold">Support inbox</h3>
                  <p className="text-muted-foreground text-sm">
                    Messages go straight to our admin team. We reply to the email used for your account (cc support@wesuplus.com),
                    usually within 2 business days.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-4">
                <div className="size-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                  <MapPin className="size-5 text-primary" />
                </div>
                <div>
                  <h3 className="font-semibold">Location</h3>
                  <p className="text-muted-foreground text-sm">Lusaka, Zambia</p>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-card border border-white/5 rounded-2xl p-8">
            {sent ? (
              <div className="text-center py-10">
                <CheckCircle2 className="size-12 text-primary mx-auto mb-4" />
                <h2 className="text-xl font-semibold mb-2">Message sent</h2>
                <p className="text-sm text-muted-foreground">
                  Thanks {name.split(" ")[0] || "there"} — our admin team will reply to {email}.
                </p>
              </div>
            ) : (
              <>
                <h2 className="text-xl font-semibold mb-6">Send a Message</h2>
                <form className="space-y-4" onSubmit={handleSubmit}>
                  <div>
                    <label className="block text-sm font-medium mb-2">Your Name</label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Mutinta Phiri"
                      autoComplete="name"
                      autoCapitalize="words"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="next"
                      className="w-full bg-secondary/50 border border-white/10 rounded-lg px-4 py-3 text-sm focus:outline-none focus:border-primary/50 text-foreground"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-2">Email</label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="next"
                      className="w-full bg-secondary/50 border border-white/10 rounded-lg px-4 py-3 text-sm focus:outline-none focus:border-primary/50 text-foreground"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-2">
                      Subject <span className="font-normal text-muted-foreground">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="e.g. Payment issue, Takedown request"
                      className="w-full bg-secondary/50 border border-white/10 rounded-lg px-4 py-3 text-sm focus:outline-none focus:border-primary/50 text-foreground"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-2">Message</label>
                    <textarea
                      rows={4}
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder="How can we help?"
                      autoCapitalize="sentences"
                      enterKeyHint="send"
                      className="w-full bg-secondary/50 border border-white/10 rounded-lg px-4 py-3 text-sm focus:outline-none focus:border-primary/50 text-foreground resize-none"
                    />
                  </div>
                  {error && (
                    <p className="text-sm text-destructive" role="alert">
                      {error}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={sending}
                    className="w-full py-3 bg-primary text-obsidian rounded-xl font-bold hover:brightness-110 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {sending && <Loader2 className="size-4 animate-spin" />}
                    {sending ? "Sending…" : "Send Message"}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>

        {user && (myTicketsQ.data?.length ?? 0) > 0 && (
          <div className="mt-16 max-w-3xl">
            <h2 className="text-2xl font-bold mb-2">Your support queries</h2>
            <p className="text-sm text-muted-foreground mb-6">
              Admin replies appear here on your ticket and are also emailed to {user.email}.
            </p>
            <div className="space-y-4">
              {(myTicketsQ.data ?? []).map((t: any) => (
                <div key={t.id} className="bg-card border border-white/5 rounded-2xl p-5">
                  <p className="font-semibold">
                    {t.subject || "Support query"}{" "}
                    <span className="ml-1 text-[11px] uppercase tracking-wide px-2 py-0.5 rounded-full bg-secondary text-muted-foreground">
                      {t.status}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    {new Date(t.created_at).toLocaleString()}
                  </p>
                  <p className="mt-3 text-sm whitespace-pre-wrap">{t.message}</p>
                  {(t.replies ?? []).map((r: any) => (
                    <div key={r.id} className="mt-3 rounded-xl bg-primary/5 border border-primary/15 p-3">
                      <p className="text-[11px] text-muted-foreground">
                        Wesu+ Support reply · {new Date(r.created_at).toLocaleString()} · emailed to{" "}
                        {r.sent_to}
                      </p>
                      <p className="mt-1 text-sm whitespace-pre-wrap">{r.body}</p>
                    </div>
                  ))}
                  {(t.replies ?? []).length === 0 && (
                    <p className="mt-3 text-xs text-muted-foreground">
                      No reply yet — we will email {user.email} when admin replies.
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
