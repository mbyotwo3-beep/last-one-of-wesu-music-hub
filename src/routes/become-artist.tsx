import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { NOINDEX_META } from "@/lib/seo";
import { routeErrorComponent } from "@/components/RouteError";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Mic2, Clock, CheckCircle2, XCircle, Ban } from "lucide-react";
import { toast } from "sonner";
import { RoleGate } from "@/components/RoleGate";
import { GenreSelect } from "@/components/GenreSelect";
import { applyAsArtist } from "@/lib/artist.functions";
import { getMyArtistOverview } from "@/lib/user.functions";
import { useAuth } from "@/hooks/use-auth";
import { TermsConsent } from "@/components/TermsConsent";
import { friendlyError } from "@/lib/friendly-error";

export const Route = createFileRoute("/become-artist")({
  head: () => ({ meta: [NOINDEX_META, { title: "Become an Artist — Wesu+" }] }),
  component: () => (
    <RoleGate require="user">
      <Page />
    </RoleGate>
  ),
  errorComponent: routeErrorComponent(),
  notFoundComponent: () => <div className="p-12 text-center">Not found</div>,
});

function Page() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const apply = useServerFn(applyAsArtist);
  const fetchOverview = useServerFn(getMyArtistOverview);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const {
    data,
    isLoading,
    isError,
    error: overviewError,
    refetch,
  } = useQuery({
    // Scoped by user: this key was the only query on the page without it.
    queryKey: ["my-artist-overview", user?.id],
    queryFn: () => fetchOverview(),
    enabled: !!user,
    retry: 1,
  });

  const m = useMutation({
    mutationFn: apply,
    onSuccess: () => {
      toast.success("Artist application submitted successfully!");
      refetch();
    },
    onError: (error) => {
      toast.error(`Failed to submit application: ${friendlyError(error)}`);
    },
  });
  const [form, setForm] = useState({ name: "", bio: "", genre: "" });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!agreedToTerms) {
      toast.error("You must agree to the Artist Terms & Conditions to submit an application.");
      return;
    }
    m.mutate({
      data: {
        ...form,
        termsAccepted: true,
        termsVersion: "2025-08-01",
      },
    });
  };

  if (isLoading) {
    return <div className="p-12 text-center text-muted-foreground">Loading…</div>;
  }

  // Without this branch a failed overview resolved to data === undefined, so
  // artist === undefined and the page fell through to the APPLICATION FORM —
  // for someone already approved or pending review. Submitting then no-ops
  // server-side while toasting "application submitted".
  if (isError) {
    return (
      <div className="max-w-xl mx-auto px-6 py-16 text-center">
        <h1 className="text-2xl font-bold mb-2">We couldn't check your artist status</h1>
        <p className="text-muted-foreground mb-6">
          {friendlyError(overviewError, "Please check your connection and try again.")}
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <button
            onClick={() => refetch()}
            className="px-5 py-2.5 rounded-full bg-primary text-primary-foreground font-semibold"
          >
            Try again
          </button>
          <Link
            to="/dashboard"
            className="px-5 py-2.5 rounded-full bg-secondary font-semibold inline-block"
          >
            Back to dashboard
          </Link>
        </div>
      </div>
    );
  }

  const artist = data?.artist;

  if (artist && artist.status === "pending") {
    return (
      <div className="max-w-xl mx-auto px-6 py-16 text-center">
        <div className="inline-flex items-center justify-center size-14 rounded-full bg-yellow-500/10 mb-4">
          <Clock className="size-6 text-yellow-500" />
        </div>
        <h1 className="text-3xl font-bold mb-2">Application under review</h1>
        <p className="text-muted-foreground mb-8">
          Thanks for applying, {artist.name}! An admin is reviewing your artist application. You'll
          be notified as soon as it's approved and you can start uploading music.
        </p>
        <div className="bg-card border border-border rounded-2xl p-6 text-left mb-6">
          <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Status</p>
          <p className="font-semibold text-yellow-500 capitalize">Pending review</p>
        </div>
        <Link
          to="/dashboard"
          className="inline-block px-5 py-2.5 rounded-full bg-secondary font-semibold"
        >
          Back to dashboard
        </Link>
      </div>
    );
  }

  if (artist && artist.status === "approved") {
    return (
      <div className="max-w-xl mx-auto px-6 py-16 text-center">
        <div className="inline-flex items-center justify-center size-14 rounded-full bg-primary/10 mb-4">
          <CheckCircle2 className="size-6 text-primary" />
        </div>
        <h1 className="text-3xl font-bold mb-2">You're already an approved artist</h1>
        <p className="text-muted-foreground mb-8">Head to your artist dashboard to manage music.</p>
        <button
          onClick={() => navigate({ to: "/artist-dashboard" })}
          className="px-5 py-2.5 rounded-full bg-primary text-primary-foreground font-semibold"
        >
          Open Artist Dashboard
        </button>
      </div>
    );
  }

  const suspended = artist?.status === "suspended";
  const rejected = artist?.status === "rejected";

  if (suspended && !form.name) {
    // Show suspension notice first; user must explicitly click to re-apply
    return (
      <div className="max-w-xl mx-auto px-6 py-16 text-center">
        <div className="inline-flex items-center justify-center size-14 rounded-full bg-orange-500/10 mb-4">
          <Ban className="size-6 text-orange-500" />
        </div>
        <h1 className="text-3xl font-bold mb-2">Account Suspended</h1>
        <p className="text-muted-foreground mb-6">
          Your artist account has been suspended by our moderation team. You may re-apply by
          agreeing to our updated Terms &amp; Conditions and submitting a new application for
          review.
        </p>
        <div className="bg-orange-500/5 border border-orange-500/20 rounded-2xl p-5 mb-8 text-left">
          <p className="text-sm font-semibold text-orange-500 mb-2">Before you re-apply:</p>
          <ul className="text-sm text-muted-foreground space-y-1.5 list-disc list-inside">
            <li>Review our Artist Terms &amp; Conditions carefully</li>
            <li>Ensure your content complies with our community guidelines</li>
            <li>Understand that repeated violations may result in permanent removal</li>
          </ul>
        </div>
        <button
          onClick={() => setForm({ ...form, name: artist?.name ?? "" })}
          className="px-6 py-3 rounded-full bg-primary text-primary-foreground font-semibold cursor-pointer hover:brightness-110 transition-all"
        >
          I Understand — Re-apply
        </button>
        <div className="mt-4">
          <Link to="/dashboard" className="text-sm text-muted-foreground hover:text-foreground">
            Back to dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto px-6 py-16">
      <div className="flex items-center gap-3 mb-6">
        <Mic2 className="size-6 text-primary" />
        <h1 className="text-3xl font-bold">
          {suspended
            ? "Re-apply After Suspension"
            : rejected
              ? "Reapply as an Artist"
              : "Become an Artist"}
        </h1>
      </div>
      {rejected && (
        <div className="mb-6 p-4 rounded-xl bg-destructive/10 border border-destructive/20 flex gap-3">
          <XCircle className="size-5 text-destructive shrink-0 mt-0.5" />
          <div className="text-sm">
            Your previous application was not approved. Update your details and submit again.
          </div>
        </div>
      )}
      {suspended && (
        <div className="mb-6 p-4 rounded-xl bg-orange-500/10 border border-orange-500/20 flex gap-3">
          <Ban className="size-5 text-orange-500 shrink-0 mt-0.5" />
          <div className="text-sm">
            Your account was previously suspended. By submitting this application and agreeing to
            our Terms &amp; Conditions, you acknowledge you will not breach our platform rules.
            Repeated violations may result in permanent removal.
          </div>
        </div>
      )}
      <p className="text-sm text-muted-foreground mb-8">
        Submit your application. An admin will review and approve you to start uploading music.
      </p>
      <form
        onSubmit={handleSubmit}
        className="bg-card border border-border rounded-2xl p-6 space-y-4"
      >
        <label className="block text-sm">
          Artist name
          <input
            required
            className="mt-1 w-full px-3 py-2 rounded-lg bg-secondary border border-border"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label className="block text-sm">
          Genre
          <GenreSelect value={form.genre} onChange={(v) => setForm({ ...form, genre: v })} />
        </label>
        <label className="block text-sm">
          Bio
          <textarea
            rows={4}
            className="mt-1 w-full px-3 py-2 rounded-lg bg-secondary border border-border"
            value={form.bio}
            onChange={(e) => setForm({ ...form, bio: e.target.value })}
          />
        </label>
        {m.error ? <p className="text-sm text-destructive">{(m.error as Error).message}</p> : null}
        <TermsConsent
          kind="artist"
          checked={agreedToTerms}
          onCheckedChange={setAgreedToTerms}
          disabled={m.isPending}
        />
        <button
          disabled={m.isPending || !agreedToTerms}
          className="px-5 py-2.5 rounded-full bg-primary text-primary-foreground font-semibold disabled:opacity-50"
        >
          {m.isPending ? "Submitting…" : "Submit application"}
        </button>
      </form>
    </div>
  );
}
