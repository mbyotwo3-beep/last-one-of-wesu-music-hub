import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { NOINDEX_META } from "@/lib/seo";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import {
  friendlyGoogleError,
  googleRedirectTo,
  googleTermsGate,
  isArtistsAppSession,
  nativeAuthCallback,
} from "@/lib/google-auth";
import { Music, Mail, Lock, User, ArrowRight, Eye, EyeOff } from "lucide-react";
import { toggleFollow } from "@/lib/follow.functions";
import { saveTrack, unsaveTrack } from "@/lib/saved-tracks.functions";
import { saveAlbum, unsaveAlbum } from "@/lib/saved-albums.functions";
import { acceptInvitation } from "@/lib/invitations.functions";
import { TermsConsent } from "@/components/TermsConsent";
import { toast } from "sonner";
import { useIsNative } from "@/hooks/use-platform";
import { routeErrorComponent } from "@/components/RouteError";
import {
  stashPendingAction,
  takePendingAction,
  mergePendingAction,
  hasPendingAction,
  safeAppRedirect,
  type PendingAction,
} from "@/lib/post-auth-action";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [NOINDEX_META,
      { title: "Sign In — Wesu+" },
      { name: "description", content: "Sign in or create an account on Wesu+ Music Streaming." },
    ],
  }),
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    redirect?: string;
    action?: string;
    artistId?: string;
    itemId?: string;
    itemType?: string;
    invite?: string;
    type?: string;
  } => ({
    redirect: typeof search.redirect === "string" ? search.redirect : undefined,
    action: typeof search.action === "string" ? search.action : undefined,
    artistId: typeof search.artistId === "string" ? search.artistId : undefined,
    itemId: typeof search.itemId === "string" ? search.itemId : undefined,
    itemType: typeof search.itemType === "string" ? search.itemType : undefined,
    // Collaboration / label invitation context (previously pointed at a
    // non-existent /register route and was dropped here, so invites died).
    invite: typeof search.invite === "string" ? search.invite : undefined,
    type: typeof search.type === "string" ? search.type : undefined,
  }),
  component: AuthPage,
  // Auth calls the server (sign-in, invitations) and renders site config. With
  // no boundary, a failed call left a listener staring at a blank page on the
  // one screen they cannot work around.
  errorComponent: routeErrorComponent("Couldn't sign you in"),
});

function AuthPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  // Google blocks OAuth inside embedded WebViews: on native the
  // authorize URL opens in the system browser and returns by deep link.
  const isNative = useIsNative();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  // Set when Google is tapped before agreeing: inline prompt + highlighted
  // checkbox, never an error banner/page and Google never loads.
  const [termsPrompt, setTermsPrompt] = useState<string | null>(null);
  const termsConsentRef = useRef<HTMLDivElement>(null);
  const handleTermsChange = (checked: boolean) => {
    setAgreedToTerms(checked);
    if (checked) setTermsPrompt(null);
  };
  // Enter-advance refs: phone keyboards show Next/Go and move through the
  // form instead of submitting early or hiding behind the keyboard.
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const { redirect, action, artistId, itemId, itemType, invite } = search;
  const acceptInviteFn = useServerFn(acceptInvitation);

  // Only same-origin paths are valid redirect targets — anything else
  // (absolute URLs, protocol-relative, /auth itself) falls back to the
  // dashboard. safeAppRedirect owns that decision so /auth can't sneak in.
  const safeRedirect = redirect ? safeAppRedirect(redirect) : undefined;

  // Invitation links survive email-confirmation signups (which create no
  // session yet) via sessionStorage, and are consumed once after auth.
  useEffect(() => {
    try {
      if (invite) sessionStorage.setItem("pending_invite", invite);
    } catch {
      /* ignore */
    }
  }, [invite]);

  // After an OAuth round-trip the page reloads with a session but without
  // the original ?action — recover the stashed intent, replay it, and land
  // back where the user started (Google-style continue flow).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (cancelled || !data.session) return;
        const params: PendingAction = { action, artistId, itemId, itemType, redirect, invite };
        const merged = mergePendingAction(params, takePendingAction(sessionStorage));
        if (cancelled || !hasPendingAction(merged)) {
          if (cancelled) return;
          // Signed in and nothing queued: a listener visiting /auth by hand
          // (a stale bookmark, a nav tap) used to be paraded the sign-in form
          // they no longer need. An explicit ?redirect goes there; intent
          // params (?action, invitations) keep the page — those flows render
          // their own signed-in completion UI; OAuth leftovers (?code/state)
          // don't count as intent. A plain visit lands on the home feed, which
          // is what the app would open on startup anyway.
          if (safeRedirect) {
            navigate({ to: safeRedirect as any, replace: true });
          } else {
            const hasIntentParams = !!(action || artistId || itemId || itemType || invite);
            const qs = new URLSearchParams(window.location.search);
            qs.delete("code");
            qs.delete("state");
            if (!hasIntentParams && Array.from(qs.keys()).length === 0) {
              navigate({ to: "/", replace: true });
            }
          }
          return;
        }
        const dest = await runPostAuthAction(merged);
        if (!cancelled) navigate({ to: dest as any });
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // After a native email-confirm round-trip the session lands via the
  // app deep link (no page reload — the WebView never left). Run the
  // stashed intent so invites/likes complete instead of idling.
  useEffect(() => {
    const onSignedIn = () => {
      // Close the system-browser OAuth tab now the deep link landed.
      import("@capacitor/browser")
        .then(({ Browser }) => Browser.close())
        .catch(() => {});
      void handlePostAuthAction();
    };
    window.addEventListener("wesu:signed-in", onSignedIn);
    return () => window.removeEventListener("wesu:signed-in", onSignedIn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Enter advances/submits — but never from a <button>. Cancelling the
  // keydown also cancels the button's activation, so pressing Enter on
  // "show password" or a terms link submitted the form instead (and on a
  // disabled submit button did nothing at all).
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, [role='button']")) return;
    e.preventDefault();
    (e.currentTarget as HTMLFormElement).requestSubmit();
  };

  // Keyboard-open viewports (and adjustPan shells) can leave the focused
  // field under the keyboard. Nudge it into view instantly — a smooth
  // animation would fight the WebView's own focus scroll and end up
  // hiding the field instead.
  const focusFieldIntoView = (e: React.FocusEvent<HTMLElement>) => {
    try {
      e.currentTarget.scrollIntoView({ block: "nearest" });
    } catch {
      /* ignore */
    }
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (mode === "signup") {
        if (!agreedToTerms) {
          setError("You must agree to the Terms & Conditions to create an account.");
          setLoading(false);
          return;
        }
        // Email-confirmation round-trips wipe the query string — stash the
        // intent so it replays after the user confirms and signs in. Stashed
        // only once the terms gate passes: doing it first left an unconsumed
        // follow/save/invite in sessionStorage for every rejected attempt.
        stashPendingAction(sessionStorage, {
          action,
          artistId,
          itemId,
          itemType,
          redirect,
          invite,
        });
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: name,
              terms_accepted: true,
              terms_accepted_at: new Date().toISOString(),
              terms_version: "2025-08-01",
            },
            // Native: the confirm link must open back in the APP (the
            // login-callback scheme), not the site in a system browser —
            // otherwise the session lands in Chrome and the app stays
            // logged out. The deep-link handler exchanges the code and
            // fires wesu:signed-in, which replays the stashed intent.
            emailRedirectTo: isNative
              ? nativeAuthCallback(isArtistsAppSession())
              : // Back to /auth, not straight to the destination: the confirm
                // link is a fresh page load, and only /auth's mount effect
                // replays the stashed intent (like/follow/save). Sending them
                // to /artists/x meant the action was never performed.
                (() => {
                  const u = new URL("/auth", window.location.origin);
                  u.searchParams.set("redirect", safeRedirect || "/dashboard");
                  if (action) u.searchParams.set("action", action);
                  if (artistId) u.searchParams.set("artistId", artistId);
                  if (itemId) u.searchParams.set("itemId", itemId);
                  if (itemType) u.searchParams.set("itemType", itemType);
                  if (invite) u.searchParams.set("invite", invite);
                  return u.toString();
                })(),
          },
        });
        if (error) throw error;
        if (!data.session) {
          setNotice(
            isNative
              ? "Account created. Check your email and tap the confirm link on this device — it opens right back in the app, signed in."
              : "Account created. Check your email to confirm your address, then sign in.",
          );
          setMode("signin");
        } else {
          await handlePostAuthAction();
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        await handlePostAuthAction();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  }

  function readPendingInvite(): string | null {
    try {
      return sessionStorage.getItem("pending_invite");
    } catch {
      return null;
    }
  }

  function clearPendingInvite() {
    try {
      sessionStorage.removeItem("pending_invite");
    } catch {
      /* ignore */
    }
  }

  /**
   * Complete the pending anonymous intent (like/follow/save/invite) and
   * return the destination — the user lands back where they started with
   * the action DONE, not just toasted. Shared by email, signup, and OAuth
   * return paths.
   */
  async function runPostAuthAction(act: PendingAction): Promise<string> {
    const dest = safeAppRedirect(act.redirect ?? safeRedirect);
    // Handle post-authentication actions like follow, save, like
    if (act.action === "follow" && act.artistId) {
      try {
        const result = await toggleFollow({ data: { artist_id: act.artistId } });
        toast.success(result.action === "followed" ? "Following artist" : "Unfollowed artist");
      } catch (err) {
        console.error("Failed to execute follow action after auth:", err);
        toast.error("Failed to follow artist");
      }
    } else if (act.action === "save" && act.itemId && act.itemType) {
      try {
        if (act.itemType === "song") {
          await saveTrack({ data: { song_id: act.itemId } });
          toast.success("Song saved to library");
        } else if (act.itemType === "album") {
          await saveAlbum({ data: { album_id: act.itemId } });
          toast.success("Album saved to library");
        }
      } catch (err) {
        console.error("Failed to execute save action after auth:", err);
        toast.error("Failed to save item");
      }
    } else if (act.action === "like" && act.itemId && act.itemType === "song") {
      try {
        await saveTrack({ data: { song_id: act.itemId } });
        toast.success("Song liked");
      } catch (err) {
        console.error("Failed to execute like action after auth:", err);
        toast.error("Failed to like song");
      }
    } else if (act.action === "addPlaylist" && act.itemId && act.itemType === "song") {
      // For add to playlist, we redirect back to the page and let the user add to playlist
      // since we need them to select which playlist
      return dest;
    } else if (act.invite || readPendingInvite()) {
      // Collaboration / label invitation accepted right after sign-in/up.
      const invitationId = act.invite ?? readPendingInvite();
      try {
        await acceptInviteFn({ data: { invitation_id: invitationId! } });
        clearPendingInvite();
        toast.success("Invitation accepted — welcome aboard!");
      } catch (err) {
        console.error("Failed to accept invitation after auth:", err);
        toast.error(
          err instanceof Error
            ? err.message
            : "Signed in, but the invitation could not be accepted",
        );
      }
    }
    return dest;
  }

  async function handlePostAuthAction() {
    const dest = await runPostAuthAction({ action, artistId, itemId, itemType, redirect, invite });
    // Redirect to the original destination
    navigate({ to: dest as any });
  }

  return (
    <div className="px-6 pt-10 pb-12 flex justify-center md:min-h-screen md:items-center md:py-12">
      {/* Top-anchored on phones: vertical centering in an over-tall
          container manufactured the "weird space" under the form (worse
          when the keyboard resizes the viewport). Desktop keeps centering.
          Inner has no auto margins — nothing to collapse or jump. */}
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center size-12 rounded-2xl bg-primary/10 mb-4">
            <Music className="size-6 text-primary" />
          </div>
          <h1 className="text-2xl font-bold">
            {mode === "signin" ? "Welcome back" : "Create account"}
          </h1>
          <p className="text-muted-foreground mt-2">
            {mode === "signin" ? "Sign in to continue streaming" : "Join Wesu+ and start listening"}
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-sm">
            {error}
          </div>
        )}

        {notice && (
          <div className="mb-4 p-3 rounded-lg bg-primary/10 border border-primary/20 text-primary text-sm">
            {notice}
          </div>
        )}

        <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} className="space-y-4">
          {mode === "signup" && (
            <div>
              <label className="block text-sm font-medium mb-2">Full Name</label>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onFocus={focusFieldIntoView}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                      emailRef.current?.focus();
                    }
                  }}
                  ref={nameRef}
                  required
                  placeholder="Your name"
                  autoComplete="name"
                  autoCapitalize="words"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="next"
                  className="w-full bg-card border border-white/10 rounded-xl pl-10 pr-4 py-3 text-sm focus:outline-none focus:border-primary/50 text-foreground placeholder:text-muted-foreground"
                />
              </div>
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
                onFocus={focusFieldIntoView}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    passwordRef.current?.focus();
                  }
                }}
                ref={emailRef}
                required
                placeholder="you@example.com"
                autoComplete="email"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                className="w-full bg-card border border-white/10 rounded-xl pl-10 pr-4 py-3 text-sm focus:outline-none focus:border-primary/50 text-foreground placeholder:text-muted-foreground"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-2">Password</label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onFocus={focusFieldIntoView}
                ref={passwordRef}
                required
                placeholder="Min 6 characters"
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                minLength={6}
                className="w-full bg-card border border-white/10 rounded-xl pl-10 pr-10 py-3 text-sm focus:outline-none focus:border-primary/50 text-foreground placeholder:text-muted-foreground"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>
          {mode === "signup" && (
            <div ref={termsConsentRef}>
              <TermsConsent
                kind="listener"
                checked={agreedToTerms}
                onCheckedChange={handleTermsChange}
                disabled={loading}
                invalid={!!termsPrompt}
              />
            </div>
          )}
          <button
            type="submit"
            disabled={loading || (mode === "signup" && !agreedToTerms)}
            className="w-full py-3 bg-primary text-obsidian rounded-xl font-bold hover:brightness-110 transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer hover:scale-105"
          >
            {loading ? (
              "Loading..."
            ) : (
              <>
                {mode === "signin" ? "Sign In" : "Create Account"}
                <ArrowRight className="size-4" />
              </>
            )}
          </button>
        </form>

        {/* Fixed-height zone: platform detection flips after mount
            (Google button on web, one-liner in app) — without reserved
            height that swap visibly jumps the form. */}
        <div className="min-h-[104px]">
          <>
            <div className="mt-6 relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-white/10" />
              </div>
              <div className="relative flex justify-center text-xs uppercase tracking-wider">
                <span className="bg-obsidian px-2 text-muted-foreground">Or</span>
              </div>
            </div>
            {mode === "signin" && (
              <div className="mt-4">
                <div ref={termsConsentRef}>
                  <TermsConsent
                    kind="listener"
                    checked={agreedToTerms}
                    onCheckedChange={handleTermsChange}
                    disabled={loading}
                    invalid={!!termsPrompt}
                  />
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={async () => {
                // Agreement BEFORE Google loads: not agreed → inline prompt,
                // highlighted checkbox, no OAuth call, no error page.
                const gate = googleTermsGate(agreedToTerms);
                if (!gate.canContinue) {
                  setTermsPrompt(gate.prompt);
                  const box = termsConsentRef.current;
                  box?.scrollIntoView({ block: "center", behavior: "smooth" });
                  box?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.focus({
                    preventScroll: true,
                  });
                  return;
                }
                setTermsPrompt(null);
                setLoading(true);
                try {
                  stashPendingAction(sessionStorage, {
                    action,
                    artistId,
                    itemId,
                    itemType,
                    redirect,
                    invite,
                  });
                  const { data, error } = await supabase.auth.signInWithOAuth({
                    provider: "google",
                    options: {
                      redirectTo: googleRedirectTo(
                        isNative,
                        window.location.origin,
                        {
                          redirect: safeRedirect,
                          action,
                          artistId,
                          itemId,
                          itemType,
                          invite,
                        },
                        isArtistsAppSession(),
                      ),
                      skipBrowserRedirect: isNative,
                    },
                  });
                  if (error) throw error;
                  if (isNative && data.url) {
                    const { Browser } = await import("@capacitor/browser");
                    await Browser.open({ url: data.url });
                  }
                } catch (err) {
                  setError(
                    friendlyGoogleError(err instanceof Error ? err.message : "Google sign-in failed"),
                  );
                } finally {
                  setLoading(false);
                }
              }}
              disabled={loading}
              aria-disabled={!agreedToTerms || undefined}
              aria-describedby="google-terms-hint"
              className={`w-full mt-6 py-3 bg-card border border-white/10 rounded-xl font-semibold transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer ${
                agreedToTerms ? "hover:bg-white/5 hover:scale-105" : "opacity-60"
              }`}
            >
              <svg className="size-4" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.19 3.33v2.77h3.55c2.08-1.92 3.28-4.74 3.28-8.11z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.55-2.77c-.98.66-2.23 1.06-3.73 1.06-2.87 0-5.3-1.94-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.86-2.59 3.29-4.53 6.16-4.53z" />
              </svg>
              Continue with Google
            </button>
            <p
              id="google-terms-hint"
              role={termsPrompt ? "alert" : undefined}
              aria-live="polite"
              className={`mt-2 min-h-5 text-center text-xs ${
                termsPrompt ? "font-medium text-amber-300" : "text-muted-foreground"
              }`}
            >
              {termsPrompt ??
                (agreedToTerms
                  ? "Terms agreed — you can continue with Google."
                  : "Agree to the Terms & Conditions above to continue with Google.")}
            </p>
          </>
        </div>

        <div className="mt-6 text-center space-y-3">
          <button
            onClick={() => {
              setMode(mode === "signin" ? "signup" : "signin");
              setTermsPrompt(null);
              setError(null);
              setNotice(null);
            }}
            className="text-sm w-full cursor-pointer inline-flex items-center justify-center gap-2 rounded-full border border-primary px-5 py-2.5 font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
          >
            {mode === "signin"
              ? "Don't have an account? Sign up"
              : "Already have an account? Sign in"}
          </button>
          {mode === "signin" && (
            <Link
              to="/forgot-password"
              className="text-sm text-primary hover:brightness-110 transition-colors block cursor-pointer"
            >
              Forgot password?
            </Link>
          )}
        </div>

        <div className="mt-8 pt-6 border-t border-white/5 text-center">
          <Link
            to="/"
            className="text-sm text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            Back to home
          </Link>
        </div>
      </div>
    </div>
  );
}
