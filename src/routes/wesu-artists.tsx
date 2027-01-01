import { createFileRoute, Link } from "@tanstack/react-router";
import { NOINDEX_META } from "@/lib/seo";
import { routeErrorComponent } from "@/components/RouteError";
import { useAuth } from "@/hooks/use-auth";
import { useUserRoles } from "@/hooks/use-roles";
import { Mic2, Building2, Upload, Wallet, BarChart3, Users, User, LogIn } from "lucide-react";

export const Route = createFileRoute("/wesu-artists")({
  head: () => ({
    meta: [NOINDEX_META, { title: "Wesu Artists — for artists & labels" }],
    links: [{ rel: "manifest", href: "/manifest-artists.webmanifest" }],
  }),
  component: Page,
  errorComponent: routeErrorComponent(),
  notFoundComponent: () => <div className="p-12 text-center">Not found</div>,
});

const card =
  "flex items-start gap-3 rounded-2xl border border-border bg-card p-4 text-left transition hover:border-primary/50";
function Card({ to, search, icon: Icon, title, body }: any) {
  return (
    <Link to={to} search={search} className={card}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
      <span>
        <span className="block font-semibold">{title}</span>
        <span className="mt-1 block text-sm text-muted-foreground">{body}</span>
      </span>
    </Link>
  );
}

function Page() {
  const { user, loading: authLoading } = useAuth();
  const { isArtist, isLabel, loading, failed } = useUserRoles();
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-[calc(var(--safe-area-inset-top,env(safe-area-inset-top))+1.5rem)]">
      <p className="text-xs font-bold uppercase tracking-widest text-primary">Wesu Artists</p>
      <h1 className="mt-2 text-3xl font-bold">Your music. Your home crowd. Your earnings, visible.</h1>
      <p className="mt-3 text-muted-foreground">
        This app is for artists and labels only — upload tonight, fans buy with mobile money,
        and you watch your earnings from here. No listener features, nothing else in the way.
      </p>

      {authLoading || (user && loading) ? (
        <p className="mt-8 text-muted-foreground">Loading your account…</p>
      ) : !user ? (
        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          <Card to="/auth" search={{ redirect: "/wesu-artists" }} icon={LogIn} title="Sign in" body="Artists and labels sign in with their Wesu account." />
          <Card to="/become-artist" icon={Mic2} title="Apply as an artist" body="Start selling your music on Wesu." />
          <Card to="/apply-label" icon={Building2} title="Apply as a label" body="Manage your roster, releases and payouts." />
        </div>
      ) : failed ? (
        <p className="mt-8 text-muted-foreground">
          We could not check your account type just now. Please reopen the app in a moment — your account is unchanged.
        </p>
      ) : !isArtist && !isLabel ? (
        <div className="mt-8">
          <p className="font-semibold">This app is for artists &amp; labels only.</p>
          <p className="mt-1 text-sm text-muted-foreground">Your account is a listener account. Apply below to join as an artist or label.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Card to="/become-artist" icon={Mic2} title="Apply as an artist" body="Start selling your music on Wesu." />
            <Card to="/apply-label" icon={Building2} title="Apply as a label" body="Manage your roster, releases and payouts." />
          </div>
        </div>
      ) : (
        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          {isArtist && (
            <>
              <Card to="/artist-studio" icon={Upload} title="Upload & releases" body="Add songs and albums, manage your catalogue." />
              <Card to="/artist-dashboard" icon={Wallet} title="Earnings & dashboard" body="Sales, earnings detail and verification." />
              <Card to="/artist-dashboard" icon={BarChart3} title="Analytics" body="See how your music is performing." />
              <Card to="/artist-profile-edit" icon={User} title="Artist profile" body="Photo, bio and public artist page." />
            </>
          )}
          {isLabel && (
            <>
              <Card to="/label-dashboard" icon={Users} title="Label roster" body="Artists, invites and royalty shares." />
              <Card to="/label-dashboard" icon={Wallet} title="Revenue & payouts" body="Label revenue, balances and payout requests." />
              <Card to="/label-dashboard" icon={Upload} title="Release requests" body="Review and manage label releases." />
              <Card to="/label-dashboard" icon={Building2} title="Label settings" body="Label profile, logo and settings." />
            </>
          )}
        </div>
      )}
    </div>
  );
}
