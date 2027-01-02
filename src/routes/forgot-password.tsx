import { createFileRoute, Link } from "@tanstack/react-router";
import { NOINDEX_META } from "@/lib/seo";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Mail, ArrowRight, Music } from "lucide-react";
import { useIsNative } from "@/hooks/use-platform";
import { isArtistsAppSession, nativeAuthCallback } from "@/lib/google-auth";
import { routeErrorComponent } from "@/components/RouteError";
import { friendlyError } from "@/lib/friendly-error";

export const Route = createFileRoute("/forgot-password")({
  head: () => ({
    meta: [NOINDEX_META,
      { title: "Reset your password — Wesu+" },
      { name: "description", content: "Reset your Wesu+ account password." },
    ],
  }),
  component: ForgotPasswordPage,
  errorComponent: routeErrorComponent("This page didn't load"),
  notFoundComponent: () => <div className="p-12 text-center">Not found</div>,
});

function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Native apps can't receive https recovery links in the WebView — point
  // the email at the app scheme so the OS opens the app (the deep-link
  // handler completes recovery there). Requires the scheme in Supabase
  // dashboard redirect URLs.
  const isNative = useIsNative();

  async function send() {
    const addr = email.trim();
    if (!addr) {
      setError("Enter the email address on your account.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(addr, {
        redirectTo: isNative
          ? `${nativeAuthCallback(isArtistsAppSession())}?type=recovery`
          : window.location.hostname.endsWith("wesuplus.com")
            ? `${window.location.origin}/reset-password`
            : "https://wesuplus.com/reset-password",
      });
      if (error) throw error;
      setSent(true);
    } catch (err) {
      setError(friendlyError(err, "We couldn't send the reset link. Please try again."));
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void send();
  }

  return (
    // Same top-anchored phone layout as /auth (see the note there): vertical
    // centring inside a min-h-screen child that already sits under the fixed
    // header and above the tab bar pushed the card ~58px below centre, made
    // the page always scroll, and put "Back to sign in" under the tab bar.
    <div className="px-6 pt-10 pb-12 flex justify-center md:min-h-screen md:items-center md:py-12">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center size-12 rounded-2xl bg-primary/10 mb-4">
            <Music className="size-6 text-primary" />
          </div>
          <h1 className="text-2xl font-bold">Forgot your password?</h1>
          <p className="text-muted-foreground mt-2">
            Enter your email and we'll send you a reset link.
          </p>
        </div>

        {sent ? (
          <div className="p-4 rounded-xl bg-primary/10 border border-primary/20 text-sm text-center">
            Check <span className="font-semibold">{email}</span> for a password reset link.
            {isNative && " Tap it on this device — it opens right back in the app."}
            {/* No way back out of this state previously: a typo'd address or a
                link that never arrived meant going back via the browser. */}
            <div className="mt-4 pt-4 border-t border-primary/20 flex flex-col sm:flex-row gap-2 justify-center">
              <button
                type="button"
                onClick={() => setSent(false)}
                className="px-4 py-2 rounded-full bg-secondary text-sm font-semibold min-h-[44px]"
              >
                Use a different email
              </button>
              <button
                type="button"
                onClick={() => void send()}
                disabled={loading}
                className="px-4 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold min-h-[44px] disabled:opacity-50"
              >
                {loading ? "Sending…" : "Resend link"}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-sm">
                {error}
              </div>
            )}
            <div>
              <label className="block text-sm font-medium mb-2">Email</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="you@example.com"
                  className="w-full bg-card border border-white/10 rounded-xl pl-10 pr-4 py-3 text-sm focus:outline-none focus:border-primary/50"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-primary text-obsidian rounded-xl font-bold hover:brightness-110 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {loading ? (
                "Sending..."
              ) : (
                <>
                  Send reset link
                  <ArrowRight className="size-4" />
                </>
              )}
            </button>
          </form>
        )}

        <div className="mt-8 text-center">
          <Link to="/auth" className="text-sm text-muted-foreground hover:text-foreground">
            Back to sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
