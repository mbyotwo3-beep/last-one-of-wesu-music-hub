import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { routeErrorComponent } from "@/components/RouteError";
import { creditLabel, formatFeatureSuffix, isCreditOnly, isPerformer } from "@/lib/credits";
import { queryOptions, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Music2, Play, Pause, ShoppingBag, Heart, ArrowLeft } from "lucide-react";
import { getSongById } from "@/lib/music.functions";
import { listSongCollaborators } from "@/lib/collabs.functions";
import { StorageImage } from "@/components/StorageImage";
import { DownloadButton } from "@/components/DownloadButton";
import { ShareMenu } from "@/components/ShareMenu";
import { usePlayer } from "@/stores/player";
import { startWithAutoQueue } from "@/lib/auto-queue";
import { useCurrency } from "@/stores/currency";
import { useSavedTrack } from "@/hooks/use-saved-track";
import { useSongEntitlement } from "@/hooks/use-song-entitlement";
import { isUuid } from "@/lib/route-params";

const songQO = (id: string) =>
  queryOptions({
    queryKey: ["song", id],
    queryFn: () => getSongById({ data: { id } }),
    staleTime: 5 * 60 * 1000,
  });

export const Route = createFileRoute("/songs/$id")({
  loader: async ({ context, params }) => {
    // Reject a malformed id before it reaches the uuid column, which would
    // otherwise 500 with a raw Postgres error.
    if (!isUuid(params.id)) throw notFound();
    const song = await context.queryClient.ensureQueryData(songQO(params.id));
    if (!song) throw notFound();
    return song;
  },
  head: ({ loaderData, params }) => ({
    meta: [
      { title: `${loaderData?.title ?? "Song"} — Wesu+` },
      {
        name: "description",
        content: `Listen to ${loaderData?.title ?? "music"} on Wesu+`,
      },
      { property: "og:type", content: "music.song" },
      { property: "og:title", content: `${loaderData?.title ?? "Song"} — Wesu+` },
      {
        property: "og:url",
        content: `https://www.wesuplus.com/songs/${encodeURIComponent(params.id)}`,
      },
    ],
    links: [
      {
        rel: "canonical",
        href: `https://www.wesuplus.com/songs/${encodeURIComponent(params.id)}`,
      },
    ],
  }),
  component: SongPage,
  errorComponent: routeErrorComponent(),
  notFoundComponent: () => <div className="p-12 text-center">Song not found.</div>,
});

function SongPage() {
  const { id } = Route.useParams();
  // Seed from the serialized loader result: the server rendered from this
  // cache; a cold client cache would suspend and disagree with the server
  // HTML (hydration error), right on the buy page.
  const bootData = Route.useLoaderData();
  const { data: song } = useSuspenseQuery({
    ...songQO(id),
    initialData: bootData,
  });
  const togglePlay = usePlayer((state) => state.togglePlay);
  const playing = usePlayer((state) => state.playing);
  const currentTrackId = usePlayer((state) => state.track?.id);
  const formatPrice = useCurrency((state) => state.formatPrice);
  const artist = song!.artist as { id: string; name: string } | null;
  const isFree = Number(song!.price ?? 0) <= 0;
  const { owned } = useSongEntitlement(id, song!.price, song!.album_id);
  const { isSaved, toggle } = useSavedTrack(id);

  // Accepted credits for this song. Public and cheap, but it must never
  // decide the page: a failed read simply shows no credits.
  const creditsFn = useServerFn(listSongCollaborators);
  const { data: creditsData } = useQuery({
    queryKey: ["song-credits", id],
    queryFn: () => creditsFn({ data: { song_id: id } }),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const credits = (creditsData ?? []).filter((c: any) => !!c?.name);

  const isCurrentTrack = currentTrackId === song!.id;
  const isPlayingThisTrack = playing && isCurrentTrack;

  const play = () => {
    if (isCurrentTrack) {
      togglePlay();
      return;
    }

    // Auto-queue: seed plays now; tail (downloads → liked → similar) fills in
    // the background so a one-song queue never strands Next/Prev.
    startWithAutoQueue({
      id: song!.id,
      title: song!.title,
      artistName: artist?.name ?? "Unknown",
      coverUrl: song!.cover_url,
      durationSeconds: song!.duration,
      price: song!.price,
    });
  };

  // Co-leads are performers and belong in the artist line; featured artists
  // render as a suffix with links; producer/writer/remixer are credits only.
  const performerCredits = credits.filter((c) => isPerformer(c.role));
  const creditOnlyCredits = credits.filter((c) => isCreditOnly(c.role));
  const coLeads = performerCredits.filter((c) => c.role === "main");
  const featuredArtists = performerCredits.filter((c) => c.role === "featured");

  const leadArtistLink = artist ? (
    <Link
      to="/artists/$id"
      params={{ id: artist.id }}
      className="text-lg text-muted-foreground hover:text-foreground hover:underline"
    >
      {artist.name}
    </Link>
  ) : (
    <p className="text-lg text-muted-foreground">Unknown artist</p>
  );

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 pb-32">
      <button
        onClick={() => window.history.back()}
        className="text-sm font-medium text-muted-foreground hover:text-foreground mb-6 inline-flex items-center gap-1.5 cursor-pointer transition-colors group"
      >
        <ArrowLeft className="size-4 group-hover:-translate-x-0.5 transition-transform" /> Back
      </button>

      <div className="rounded-3xl bg-gradient-to-br from-primary/30 via-card to-background p-6 md:p-10 shadow-2xl shadow-primary/10 border border-border/50">
        <div className="flex flex-col sm:flex-row items-center sm:items-end gap-7">
          <StorageImage
            bucket="album-art"
            path={song!.cover_url}
            alt={song!.title}
            className="size-56 rounded-2xl overflow-hidden bg-card shadow-2xl object-cover shrink-0"
          />
          <div className="min-w-0 text-center sm:text-left">
            <p className="text-sm font-semibold text-primary uppercase tracking-wider">Song</p>
            <h1 className="mt-2 text-4xl md:text-6xl font-black tracking-tight break-words">
              {song!.title}
            </h1>
            {/* Spotify's artist line: co-leads are joined with " & " and ARE
                the artist; a feature sits in a "(feat. X)" suffix with links. */}
            <div className="mt-3 flex flex-wrap items-baseline gap-x-2">
              {leadArtistLink}
              {coLeads.map((c) => (
                <span key={c.id} className="text-lg text-muted-foreground">
                  {" & "}
                  {c.artistId ? (
                    <Link
                      to="/artists/$id"
                      params={{ id: c.artistId }}
                      className="hover:text-foreground hover:underline"
                    >
                      {c.name}
                    </Link>
                  ) : (
                    <span>{c.name}</span>
                  )}
                </span>
              ))}
              {featuredArtists.length > 0 && (
                <span className="text-lg text-muted-foreground">
                  {" (feat. "}
                  {featuredArtists.map((f, i) => (
                    <span key={f.id}>
                      {i > 0 && " & "}
                      {f.artistId ? (
                        <Link
                          to="/artists/$id"
                          params={{ id: f.artistId }}
                          className="hover:text-foreground hover:underline"
                        >
                          {f.name}
                        </Link>
                      ) : (
                        <span>{f.name}</span>
                      )}
                    </span>
                  ))}
                  {")"}
                </span>
              )}
            </div>
            {/* Credits: features and production credits, which existed in the
                database but were never rendered anywhere. A featured artist or
                a credited producer/writer with an account links to their page;
                a name-only credit shows as a plain name. */}
            {creditOnlyCredits.length > 0 ? (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                {creditOnlyCredits.map((c) => (
                  <span key={c.id} className="text-sm text-muted-foreground">
                    <span className="font-medium text-foreground">
                      {c.artistId ? (
                        <Link
                          to="/artists/$id"
                          params={{ id: c.artistId }}
                          className="hover:underline"
                        >
                          {c.name}
                        </Link>
                      ) : (
                        c.name
                      )}
                    </span>{" "}
                    {creditLabel(c.role)}
                  </span>
                ))}
              </div>
            ) : null}
            <p className="mt-3 text-sm text-muted-foreground">
              {song!.genre ?? "Music"}
              {song!.explicit ? " · Explicit" : ""}
              {song!.duration
                ? ` · ${Math.floor(song!.duration / 60)}:${String(song!.duration % 60).padStart(2, "0")}`
                : ""}
            </p>
          </div>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={play}
            className="inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 font-bold text-primary-foreground transition-transform hover:scale-105"
          >
            {isPlayingThisTrack ? (
              <Pause className="size-5 fill-current" />
            ) : (
              <Play className="size-5 fill-current" />
            )}
            {isPlayingThisTrack ? "Pause" : "Play"}
          </button>
          {isFree || owned ? (
            <DownloadButton
              songId={song!.id}
              label="Download"
              title={song!.title}
              artistName={artist?.name}
              coverUrl={song!.cover_url}
            />
          ) : (
            <Link
              to="/checkout"
              search={{ item: "song", id: song!.id }}
              className="inline-flex items-center gap-2 rounded-full bg-secondary px-6 py-3 font-bold hover:bg-accent"
            >
              <ShoppingBag className="size-5" /> Buy {formatPrice(song!.price)}
            </Link>
          )}
          <button
            onClick={toggle}
            className="inline-flex items-center gap-2 rounded-full bg-secondary px-6 py-3 font-bold hover:bg-accent transition-colors"
          >
            <Heart className={`size-5 ${isSaved ? "fill-primary text-primary" : ""}`} />
            {isSaved ? "Liked" : "Like"}
          </button>
          <ShareMenu
            songId={song!.id}
            songTitle={song!.title}
            albumId={song!.album_id ?? undefined}
            artistId={artist?.id}
            artistName={artist?.name}
            type="song"
            className="relative z-20"
          />
        </div>
      </div>

      <div className="mt-8 flex items-center gap-3 text-sm text-muted-foreground">
        <Music2 className="size-5 text-primary" />
        {(song!.play_count ?? 0).toLocaleString()} plays
      </div>
    </div>
  );
}
