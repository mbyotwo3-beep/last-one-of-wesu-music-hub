import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { NOINDEX_META } from "@/lib/seo";
import { routeErrorComponent } from "@/components/RouteError";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Upload,
  TrendingUp,
  DollarSign,
  Music,
  BarChart3,
  Settings,
  Users,
  CheckCircle2,
  Clock,
  ShieldAlert,
  Trash2,
  AlertTriangle,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "../hooks/use-auth";
import { useUserRoles } from "@/hooks/use-roles";
import { usePlatform, useIsMobile } from "@/hooks/use-platform";
import { getMyArtistOverview } from "@/lib/user.functions";
import { getMyArtistAnalytics } from "@/lib/analytics.functions";
import { getMyEarningsDetail } from "@/lib/financials.functions";
import {
  requestArtistVerification,
  deleteSong,
  deleteAlbum,
  listMyAlbums,
} from "@/lib/artist.functions";
import { getVerificationConfig } from "@/lib/pricing.functions";
import { useCurrency } from "@/stores/currency";
import { RoleGate } from "@/components/RoleGate";
import { toast } from "sonner";
import { AnalyticsSection } from "@/components/AnalyticsSection";
import { EarningsSection } from "@/components/EarningsSection";
import { friendlyError } from "@/lib/friendly-error";

export const Route = createFileRoute("/artist-dashboard")({
  head: () => ({
    meta: [NOINDEX_META, { title: "Artist Dashboard — Wesu+" }],
  }),
  component: () => (
    <RoleGate require="user">
      <ArtistDashboardPage />
    </RoleGate>
  ),
  errorComponent: routeErrorComponent(),
  notFoundComponent: () => <div className="p-12 text-center">Not found</div>,
});

function ArtistDashboardPage() {
  const { user, loading } = useAuth();
  const { isArtist } = useUserRoles();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const fetchOverview = useServerFn(getMyArtistOverview);
  const fetchAnalytics = useServerFn(getMyArtistAnalytics);
  const fetchEarnings = useServerFn(getMyEarningsDetail);
  const requestVerificationFn = useServerFn(requestArtistVerification);
  const verificationConfigFn = useServerFn(getVerificationConfig);
  const deleteSongFn = useServerFn(deleteSong);
  const deleteAlbumFn = useServerFn(deleteAlbum);
  const listAlbumsFn = useServerFn(listMyAlbums);
  const formatPrice = useCurrency((s) => s.formatPrice);

  const [songToDelete, setSongToDelete] = useState<{ id: string; title: string } | null>(null);
  const [albumToDelete, setAlbumToDelete] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => {
    if (!loading && !user)
      navigate({
        to: "/auth",
        search: { redirect: window.location.pathname + window.location.search },
      });
  }, [user, loading, navigate]);

  const { data, isLoading, error } = useQuery({
    queryKey: ["artist-overview", user?.id],
    queryFn: () => fetchOverview(),
    enabled: !!user,
    retry: 1,
  });
  const { data: analytics } = useQuery({
    queryKey: ["artist-analytics", user?.id],
    queryFn: () => fetchAnalytics(),
    enabled: !!user,
    staleTime: 60_000,
  });

  const { data: earningsDetail, isLoading: earningsLoading } = useQuery({
    queryKey: ["artist-earnings-detail", user?.id],
    queryFn: () => fetchEarnings(),
    enabled: !!user,
    staleTime: 120_000,
  });

  const { data: verificationConfig } = useQuery({
    queryKey: ["verification-config"],
    queryFn: () => verificationConfigFn(),
    retry: false,
  });

  const verificationMutation = useMutation({
    mutationFn: requestVerificationFn,
    onSuccess: () => {
      toast.success(
        "🎉 Verification application submitted! You're one step closer to the verified badge!",
      );
      qc.invalidateQueries({ queryKey: ["artist-overview", user?.id] });
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteSongFn,
    onSuccess: (res) => {
      toast.success(`🗑️ Track "${res.title}" deleted successfully.`);
      setSongToDelete(null);
      qc.invalidateQueries({ queryKey: ["artist-overview", user?.id] });
      qc.invalidateQueries({ queryKey: ["my-songs"] });
      qc.invalidateQueries({ queryKey: ["my-albums"] });
      // Clear home shelves immediately so deleted covers vanish, no ghost.
      qc.invalidateQueries({ queryKey: ["home-discover"] });
      qc.invalidateQueries({ queryKey: ["recent-albums"] });
      qc.invalidateQueries({ queryKey: ["active-carousels"] });
      qc.invalidateQueries({ queryKey: ["active-hero-slides"] });
    },
    onError: (err: Error) => {
      toast.error(`Failed to delete track: ${err.message}`);
    },
  });

  const { data: myAlbums } = useQuery({
    queryKey: ["my-albums", user?.id],
    queryFn: () => listAlbumsFn(),
    enabled: !!user,
    staleTime: 60_000,
  });

  const deleteAlbumMutation = useMutation({
    mutationFn: deleteAlbumFn,
    onSuccess: (res: any) => {
      toast.success(`🗑️ Album "${res.title}" + ${res.deletedSongs ?? 0} song(s) deleted.`);
      setAlbumToDelete(null);
      qc.invalidateQueries({ queryKey: ["artist-overview", user?.id] });
      qc.invalidateQueries({ queryKey: ["my-songs"] });
      qc.invalidateQueries({ queryKey: ["my-albums"] });
      qc.invalidateQueries({ queryKey: ["home-discover"] });
      qc.invalidateQueries({ queryKey: ["recent-albums"] });
      qc.invalidateQueries({ queryKey: ["active-carousels"] });
      qc.invalidateQueries({ queryKey: ["active-hero-slides"] });
    },
    onError: (err: Error) => {
      toast.error(`Failed to delete album: ${err.message}`);
    },
  });

  if (loading || !user) return null;
  if (error) {
    return (
      <div className="max-w-2xl mx-auto p-12 text-center">
        <p className="text-destructive mb-4">Failed to load artist data</p>
        <p className="text-sm text-muted-foreground">
          {/* Server internals must not reach the screen: this used to render
              the raw message, which for a 500 was PostgREST JSON and for an
              expired session read "Unauthorized: Invalid token". A human
              sentence plus a retry tells the artist what to do. */}
          {friendlyError(error, "We couldn't load your dashboard. Try again in a moment.")}
        </p>
      </div>
    );
  }
  if (isLoading)
    return <div className="p-12 text-center text-muted-foreground">Loading artist data…</div>;
  if (!data)
    return <div className="p-12 text-center text-muted-foreground">No artist data available</div>;

  if (!data.artist) {
    return (
      <div className="max-w-2xl mx-auto p-12 text-center">
        <Music className="size-12 mx-auto mb-4 text-muted-foreground" />
        <h1 className="text-2xl font-bold mb-2">You're not an artist yet</h1>
        <p className="text-muted-foreground mb-6">
          {isArtist
            ? "You have the artist role but no artist profile. Apply for an artist account to start uploading music."
            : "Your account is not an artist account yet. Apply for an artist account to start uploading music."}
        </p>
        <Link
          to="/become-artist"
          className="inline-block px-5 py-2.5 rounded-full bg-primary text-primary-foreground font-semibold cursor-pointer hover:scale-105 transition-transform"
        >
          Apply now
        </Link>
      </div>
    );
  }

  if (data.artist.status === "suspended") {
    // Suspended, not deleted: the account and its media are kept, but hidden
    // from the public (RLS shows non-approved artists' media only to the
    // owner and staff). The artist can reapply by re-agreeing to the T&C.
    const suspendedSongs = (data as any).uploadedSongs ?? [];
    const suspendedAlbums = myAlbums ?? [];
    return (
      <div className="max-w-2xl mx-auto p-6 py-12">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center size-14 rounded-full bg-destructive/10 mb-4">
            <ShieldAlert className="size-6 text-destructive" />
          </div>
          <h1 className="text-2xl font-bold mb-2">Artist account suspended</h1>
          <p className="text-muted-foreground mb-2">
            Your artist account has been suspended by the moderation team. Your music and profile
            are hidden from the public while suspended — only you and the moderation team can see
            them. Nothing has been deleted.
          </p>
          <p className="text-sm text-muted-foreground">
            To restore your account, review and re-agree to the Artist Terms &amp; Conditions,
            confirming you won't breach them again. An admin will then review your application.
          </p>
          <Link
            to="/become-artist"
            className="inline-block mt-6 px-5 py-2.5 rounded-full bg-primary text-primary-foreground font-semibold cursor-pointer hover:scale-105 transition-transform"
          >
            I understand — Re-apply
          </Link>
        </div>

        {(suspendedSongs.length > 0 || suspendedAlbums.length > 0) && (
          <div className="bg-card border border-border rounded-2xl p-6 text-left">
            <p className="text-xs uppercase tracking-wider text-muted-foreground mb-3">
              Your media (only visible to you and moderation)
            </p>
            {suspendedAlbums.length > 0 && (
              <div className="mb-4">
                <p className="text-sm font-semibold mb-1">
                  Albums ({suspendedAlbums.length})
                </p>
                <ul className="text-sm text-muted-foreground list-disc list-inside">
                  {suspendedAlbums.map((a: any) => (
                    <li key={a.id}>{a.title}</li>
                  ))}
                </ul>
              </div>
            )}
            {suspendedSongs.length > 0 && (
              <div>
                <p className="text-sm font-semibold mb-1">Songs ({suspendedSongs.length})</p>
                <ul className="text-sm text-muted-foreground list-disc list-inside">
                  {suspendedSongs.map((s: any) => (
                    <li key={s.id}>{s.title}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  if (data.artist.status !== "approved") {
    const isRejected = data.artist.status === "rejected";
    return (
      <div className="max-w-2xl mx-auto p-12 text-center">
        <div
          className={`inline-flex items-center justify-center size-14 rounded-full mb-4 ${
            isRejected ? "bg-destructive/10" : "bg-yellow-500/10"
          }`}
        >
          <Music className={`size-6 ${isRejected ? "text-destructive" : "text-yellow-500"}`} />
        </div>
        <h1 className="text-2xl font-bold mb-2">
          {isRejected ? "Application not approved" : "Application under review"}
        </h1>
        <p className="text-muted-foreground mb-6">
          {isRejected
            ? "Your artist application was not approved. You can update your details and reapply."
            : "Thanks for applying! An admin is reviewing your artist application. You'll get a notification once it's approved and you can start uploading music."}
        </p>
        <div className="bg-card border border-border rounded-2xl p-6 text-left">
          <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Artist name</p>
          <p className="font-semibold mb-3">{data.artist.name}</p>
          {data.artist.genre && (
            <>
              <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Genre</p>
              <p className="font-semibold mb-3">{data.artist.genre}</p>
            </>
          )}
          <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Status</p>
          <p
            className={`font-semibold capitalize ${
              isRejected ? "text-destructive" : "text-yellow-500"
            }`}
          >
            {data.artist.status}
          </p>
        </div>
      </div>
    );
  }

  const isVerified = data.artist.verified;
  const verificationStatus = (data.artist as any).verification_status ?? "none";
  const followerCount = data.totalFollowers ?? 0;
  const allTracks = (data as any).uploadedSongs ?? data.topSongs ?? [];

  const stats = [
    { label: "Total Followers", value: followerCount.toLocaleString(), icon: Users },
    { label: "Total Listens / Plays", value: data.totalPlays.toLocaleString(), icon: TrendingUp },
    { label: "Total Revenue", value: formatPrice(data.totalRevenueZmw), icon: DollarSign },
    { label: "Songs", value: String(data.totalSongs), icon: Music },
  ];

  return (
    <div className="min-h-screen pb-24">
      <div className="max-w-7xl mx-auto px-6 py-12">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-3xl font-bold">{data.artist.name}</h1>
              {isVerified && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-primary/10 text-primary text-xs font-semibold">
                  <CheckCircle2 className="size-3.5" /> Verified
                </span>
              )}
            </div>
            <p className="text-muted-foreground">Artist Dashboard</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/collabs"
              className="px-4 py-2 rounded-lg text-sm font-semibold bg-secondary hover:bg-secondary/80 border border-border transition-colors inline-flex items-center gap-2 cursor-pointer"
            >
              <Users className="size-4" /> Collaborations
            </Link>
            <Link
              to="/artist-profile-edit"
              className="px-4 py-2 rounded-lg text-sm font-semibold bg-accent hover:bg-accent/80 transition-colors inline-flex items-center gap-2 cursor-pointer"
            >
              <Settings className="size-4" /> Edit Profile
            </Link>
            <Link
              to="/artist-studio"
              className="px-4 py-2 rounded-lg text-sm font-semibold bg-primary text-primary-foreground inline-flex items-center gap-2 cursor-pointer hover:scale-105 transition-transform"
            >
              <Upload className="size-4" /> Open Studio
            </Link>
          </div>
        </div>

        {/* Metric Cards Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          {stats.map((stat) => (
            <div key={stat.label} className="bg-card border border-border rounded-2xl p-6">
              <stat.icon className="size-5 text-primary mb-4" />
              <p className="text-2xl font-bold">{stat.value}</p>
              <p className="text-xs text-muted-foreground mt-1">{stat.label}</p>
            </div>
          ))}
        </div>

        <div className="mb-8">
          <AnalyticsSection data={analytics} scope="artist" title="Audience analytics" />
        </div>

        <div className="mb-8">
          <EarningsSection data={earningsDetail as any} isLoading={earningsLoading} />
        </div>

        {/* Verification Status Banner / Application Card */}
        <div className="bg-card border border-border rounded-2xl p-6 mb-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <CheckCircle2
                  className={`size-5 ${isVerified ? "text-primary" : "text-muted-foreground"}`}
                />
                <h2 className="text-lg font-semibold">Artist Verification</h2>
              </div>
              <p className="text-sm text-muted-foreground">
                {isVerified
                  ? "Your artist profile is officially verified by Wesu+ staff."
                  : verificationStatus === "pending"
                    ? "Your verification application is currently under review by Admin / Superadmin."
                    : `Get the verified badge on your profile. Verification requires at least ${verificationConfig?.min_followers ?? 100} followers and over K${verificationConfig?.min_earnings ?? 500} in total earnings.`}
              </p>
            </div>

            {!isVerified && (
              <div className="flex items-center gap-4 shrink-0">
                <div className="text-xs text-muted-foreground space-y-1">
                  <div className="flex items-center justify-between gap-4">
                    <span>Followers:</span>
                    <span
                      className={`font-semibold ${followerCount >= (verificationConfig?.min_followers ?? 100) ? "text-primary" : "text-foreground"}`}
                    >
                      {followerCount} / {verificationConfig?.min_followers ?? 100}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span>Earnings:</span>
                    <span
                      className={`font-semibold ${data.totalRevenueZmw > (verificationConfig?.min_earnings ?? 500) ? "text-primary" : "text-foreground"}`}
                    >
                      K{data.totalRevenueZmw.toFixed(2)} / K
                      {verificationConfig?.min_earnings ?? 500}
                    </span>
                  </div>
                </div>

                {verificationStatus === "pending" ? (
                  <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-yellow-500/15 text-yellow-500 text-xs font-semibold">
                    <Clock className="size-4" /> Under Review
                  </span>
                ) : (
                  <button
                    onClick={() => verificationMutation.mutate(undefined as never)}
                    disabled={!data.eligibleForVerification || verificationMutation.isPending}
                    className="px-4 py-2 rounded-full bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-40 hover:scale-105 transition-all cursor-pointer"
                  >
                    {verificationMutation.isPending ? "Submitting..." : "Apply for Verification"}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Top / Uploaded Songs */}
        <div className="bg-card border border-border rounded-2xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <BarChart3 className="size-5 text-primary" />
              Uploaded Tracks ({allTracks.length})
            </h2>
            <Link
              to="/artist-studio"
              className="text-xs text-primary hover:underline inline-flex items-center gap-1 font-medium"
            >
              <Upload className="size-3.5" /> Upload New Track
            </Link>
          </div>

          {allTracks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No tracks yet. Open Studio to upload your first song.
            </p>
          ) : (
            <div className="space-y-2">
              {allTracks.map((track: any, i: number) => {
                const isPending = track.status === "pending";
                const isRejected = track.status === "rejected";
                const isTakenDown = track.status === "taken_down";
                const isApproved = track.status === "approved";

                return (
                  <div
                    key={track.id}
                    className="flex items-center gap-4 p-3 rounded-xl hover:bg-accent/60 transition-colors border border-border/40"
                  >
                    <span className="w-6 text-sm text-muted-foreground">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-medium truncate">{track.title}</p>
                        {isPending && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-yellow-500/10 text-yellow-500 text-[11px] font-medium shrink-0">
                            <Clock className="size-3" /> Waiting for approval
                          </span>
                        )}
                        {isApproved && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[11px] font-medium shrink-0">
                            <CheckCircle2 className="size-3" /> Approved
                          </span>
                        )}
                        {isRejected && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-destructive/10 text-destructive text-[11px] font-medium shrink-0">
                            <AlertTriangle className="size-3" /> Rejected
                          </span>
                        )}
                        {isTakenDown && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-destructive/10 text-destructive text-[11px] font-medium shrink-0">
                            <ShieldAlert className="size-3" /> Taken Down
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {(track.play_count ?? 0).toLocaleString()} listens
                        {track.genre ? ` • ${track.genre}` : ""}
                        {track.created_at
                          ? ` • Uploaded ${new Date(track.created_at).toLocaleDateString()}`
                          : ""}
                      </p>
                    </div>
                    <span className="text-sm font-medium">{formatPrice(track.price)}</span>
                    <button
                      onClick={() => setSongToDelete({ id: track.id, title: track.title })}
                      className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                      title="Delete song"
                      aria-label={`Delete ${track.title}`}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {/* Albums — previously invisible, which is why deleted albums felt
            "never even in the dashboard". Deleting here removes the album +
            all its songs + featured slots + storage, so no ghost cover. */}
          <div className="bg-card border border-border rounded-2xl p-6 mt-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">Albums ({myAlbums?.length ?? 0})</h2>
              <Link
                to="/artist-studio"
                className="text-xs text-primary hover:underline font-medium"
              >
                Create album in Studio
              </Link>
            </div>
            {!myAlbums || myAlbums.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No albums yet. Albums you create in Studio will appear here with delete controls.
              </p>
            ) : (
              <div className="space-y-2">
                {(myAlbums as any[]).map((al) => (
                  <div
                    key={al.id}
                    className="flex items-center gap-4 p-3 rounded-xl border border-border/40 hover:bg-accent/60 transition-colors"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{al.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {al.release_date
                          ? `Released ${new Date(al.release_date).toLocaleDateString()}`
                          : "No release date"}
                      </p>
                    </div>
                    <Link
                      to="/albums/$id"
                      params={{ id: al.id }}
                      className="text-xs text-primary hover:underline shrink-0"
                    >
                      Open
                    </Link>
                    <button
                      onClick={() => setAlbumToDelete({ id: al.id, title: al.title })}
                      className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                      title="Delete album + its songs"
                      aria-label={`Delete album ${al.title}`}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Delete Song Confirmation Modal */}
      {songToDelete && (
        <DeleteModalShell onClose={() => setSongToDelete(null)}>
          <div className="bg-card border border-border rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-destructive">
                <AlertTriangle className="size-5" />
                <h3 className="font-semibold text-lg text-foreground">Delete Song</h3>
              </div>
              <button
                onClick={() => setSongToDelete(null)}
                className="text-muted-foreground hover:text-foreground p-1"
              >
                <X className="size-5" />
              </button>
            </div>

            <p className="text-sm text-muted-foreground">
              Are you sure you want to permanently delete{" "}
              <strong className="text-foreground">"{songToDelete.title}"</strong>? This action
              cannot be undone. All playlists, likes, and streaming records for this song will be
              removed.
            </p>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setSongToDelete(null)}
                disabled={deleteMutation.isPending}
                className="px-4 py-2 rounded-full bg-secondary border border-border text-sm font-medium hover:bg-accent cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate({ data: { id: songToDelete.id } })}
                className="px-4 py-2 rounded-full bg-destructive text-destructive-foreground text-sm font-semibold hover:bg-destructive/90 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {deleteMutation.isPending ? "Deleting…" : "Delete Song"}
              </button>
            </div>
          </div>
        </DeleteModalShell>
      )}
      {/* Delete Album Confirmation Modal */}
      {albumToDelete && (
        <DeleteModalShell onClose={() => setAlbumToDelete(null)}>
          <div className="bg-card border border-border rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-destructive">
                <AlertTriangle className="size-5" />
                <h3 className="font-semibold text-lg text-foreground">Delete Album</h3>
              </div>
              <button
                onClick={() => setAlbumToDelete(null)}
                className="text-muted-foreground hover:text-foreground p-1"
              >
                <X className="size-5" />
              </button>
            </div>
            <p className="text-sm text-muted-foreground">
              Delete <strong className="text-foreground">"{albumToDelete.title}"</strong> and{" "}
              <strong className="text-foreground">all songs inside it</strong>? Covers, featured
              slots, and audio files are removed too. Purchases are kept as receipts. This cannot be
              undone.
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setAlbumToDelete(null)}
                disabled={deleteAlbumMutation.isPending}
                className="px-4 py-2 rounded-full bg-secondary border border-border text-sm font-medium hover:bg-accent cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteAlbumMutation.isPending}
                onClick={() => deleteAlbumMutation.mutate({ data: { id: albumToDelete.id } })}
                className="px-4 py-2 rounded-full bg-destructive text-destructive-foreground text-sm font-semibold hover:bg-destructive/90 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {deleteAlbumMutation.isPending ? "Deleting…" : "Delete Album + Songs"}
              </button>
            </div>
          </div>
        </DeleteModalShell>
      )}
    </div>
  );
}

// Shared modal shell: overlay click + Escape dismiss (previously X/Cancel only,
// so a stuck modal had no escape hatch).
function DeleteModalShell({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}
