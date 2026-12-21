import { createFileRoute, Link } from "@tanstack/react-router";
import { canonicalLink } from "@/lib/seo";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { asArrayLenient, assertList } from "@/lib/as-array";
import { loaderGracefulAll } from "@/lib/loader-graceful";
import { HorizontalShelf } from "@/components/HorizontalShelf";
import { StorageImage } from "@/components/StorageImage";
import { usePlayer } from "@/stores/player";
import {
  getFeaturedAlbums,
  getNewReleases,
  getTrendingSongs,
  getTopArtists,
  getRecentAlbums,
  getPublicPlaylists,
  getGenres,
  getSongsByGenre,
  getTopSongsByGenres,
  getForYou,
} from "@/lib/music.functions";
import {
  TrackCard,
  AlbumTile,
  ArtistTile,
  GenreTile,
  PlaylistTile,
} from "@/components/discover/TrackCard";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { getRecentlyPlayed } from "@/lib/play-history.functions";
import { useAuth } from "@/hooks/use-auth";
import { DownloadButton } from "@/components/DownloadButton";
import { ShareMenu } from "@/components/ShareMenu";
import { RouteError as SharedRouteError } from "@/components/RouteError";

// A Vercel-edge burst can answer a client server-fn call with a non-array
// payload. These options bound the damage: the payload is not treated as
// fresh for more than 30s, and rejected calls are retried twice before the
// empty state is accepted. (The SW precache flood that CAUSED those bursts
// is paced in public/sw.js — this is the resilience net.)
const burstResilient = { staleTime: 30_000, retry: 2, retryDelay: 800 } as const;

/**
 * Stagger the Browse shelves — in the browser only.
 *
 * Browse is the only screen that fires ~8 data calls at the same instant, and
 * on constrained network paths (the test emulator's proxy spaces TCP dials
 * 900ms apart and the edge rate-limits bursts) those parallel dials queue up
 * and come back as empty 200s — which used to render as "No music yet" even
 * though the same data rendered fine over SSR and in a plain browser. Spacing
 * the calls out keeps every dial alone in its queue. Total added latency is
 * under 3s, all overlapping with rendering.
 *
 * On the server this is a no-op: the loader awaits these same queries during
 * SSR, and a server-side delay would slow every /browse render for crawlers
 * and direct hits that never had the dial-queue problem.
 */
const stagger = (ms: number) => async <T,>(fn: () => Promise<T>): Promise<T> => {
  if (ms > 0 && typeof window !== "undefined") {
    await new Promise((ok) => setTimeout(ok, ms));
  }
  return fn();
};

/** A non-array payload is a failed call, so React Query retries it. */
const listCall =
  <T,>(label: string, fn: () => Promise<T>) =>
  async () =>
    assertList(await fn(), label);

const featuredQO = queryOptions({
  queryKey: ["browse-featured"],
  queryFn: () => stagger(0)(listCall("browse:featured", getFeaturedAlbums)),
  ...burstResilient,
});
const newReleasesQO = queryOptions({
  queryKey: ["browse-new"],
  queryFn: () => stagger(350)(listCall("browse:new-releases", getNewReleases)),
  ...burstResilient,
});
const trendingQO = queryOptions({
  queryKey: ["browse-trending"],
  queryFn: () => stagger(700)(listCall("browse:trending", getTrendingSongs)),
  ...burstResilient,
});
const topArtistsQO = queryOptions({
  queryKey: ["browse-artists"],
  queryFn: () => stagger(1050)(listCall("browse:top-artists", getTopArtists)),
  ...burstResilient,
});
const recentAlbumsQO = queryOptions({
  queryKey: ["browse-recent-albums"],
  queryFn: () => stagger(1400)(listCall("browse:recent-albums", getRecentAlbums)),
  ...burstResilient,
});
const playlistsQO = queryOptions({
  queryKey: ["browse-playlists"],
  queryFn: () => stagger(1750)(listCall("browse:playlists", getPublicPlaylists)),
  ...burstResilient,
});
const genresQO = queryOptions({
  queryKey: ["browse-genres"],
  queryFn: () => stagger(2100)(listCall("browse:genres", getGenres)),
  ...burstResilient,
});
const genreSongsQO = (genre: string) =>
  queryOptions({
    queryKey: ["browse-genre-songs", genre],
    queryFn: listCall(`browse:genre-songs:${genre}`, () =>
      getSongsByGenre({ data: { genre, limit: 24 } }),
    ),
    ...burstResilient,
    enabled: !!genre,
  });
const topSongsByGenresQO = queryOptions({
  queryKey: ["browse-top-genre-songs"],
  queryFn: () => stagger(2450)(listCall("browse:top-genre-songs", getTopSongsByGenres)),
  ...burstResilient,
});
const forYouQO = queryOptions({
  queryKey: ["browse-for-you"],
  queryFn: async () => {
    const value = await getForYou();
    if (!value || typeof value !== "object" || !Array.isArray((value as { forYou?: unknown }).forYou)) {
      throw new Error("Malformed for-you response");
    }
    return value;
  },
  ...burstResilient,
});

export const Route = createFileRoute("/browse")({
  head: () => ({
    meta: [
      { title: "Browse — Wesu+" },
      {
        name: "description",
        content: "Discover and stream the best Zambian and African music on Wesu+.",
      },
    ],
    links: [canonicalLink("/browse")],
  }),
  validateSearch: (search: Record<string, unknown>): { genre?: string } =>
    typeof search.genre === "string" ? { genre: search.genre } : {},
  loader: async ({ context }) => {
    // Awaited so these seven shelves are in the server HTML. Left
    // fire-and-forget, the loader returned immediately and every shelf waited
    // for hydration, so a crawler or a slow first paint saw an empty page.
    // Promise.all over the seven, so they run concurrently rather than
    // sequentially — awaiting them one by one would have serialised the page.
    // Awaited so these seven shelves are in the server HTML. Left
    // fire-and-forget, the loader returned immediately and every shelf waited
    // for hydration, so a crawler or a slow first paint saw an empty page.
    // Promise.all over the seven, so they run concurrently rather than
    // sequentially — awaiting them one by one would have serialised the page.
    //
    // Failures are tolerated. With the data off this loader cannot succeed, and
    // an unhandled rejection replaced /browse — a main navigation tab — with an
    // error screen. Each shelf already reads through useOfflineList, which
    // renders the last snapshot offline, so continuing here is what lets that
    // fallback actually run.
    await loaderGracefulAll([
      context.queryClient.ensureQueryData(featuredQO),
      context.queryClient.ensureQueryData(newReleasesQO),
      context.queryClient.ensureQueryData(trendingQO),
      context.queryClient.ensureQueryData(topArtistsQO),
      context.queryClient.ensureQueryData(recentAlbumsQO),
      context.queryClient.ensureQueryData(playlistsQO),
      context.queryClient.ensureQueryData(genresQO),
    ]);
  },
  component: BrowseRoute,
  pendingComponent: BrowsePending,
  errorComponent: SharedRouteError,
});

/** Shown while the shelves load, so Browse is never an empty black screen. */
function BrowsePending() {
  return (
    <div className="min-h-screen bg-background pb-24">
      <div className="lg:max-w-[calc(100vw-16rem)] lg:ml-auto px-4 md:px-6 py-6 md:py-8 space-y-10">
        <header>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight">Browse</h1>
          <p className="text-muted-foreground mt-1">Loading music, charts and moods…</p>
        </header>
        {[0, 1].map((row) => (
          <div key={row} className="space-y-4">
            <div className="h-6 w-40 rounded bg-secondary/60 animate-pulse" />
            <div className="grid grid-flow-col auto-cols-[9rem] gap-4 overflow-hidden">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="space-y-2">
                  <div className="aspect-square rounded-xl bg-secondary/60 animate-pulse" />
                  <div className="h-3 w-3/4 rounded bg-secondary/60 animate-pulse" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function BrowseRoute() {
  return <BrowsePage />;
}

function BrowsePage() {
  const { data: featuredData } = useSuspenseQuery(featuredQO);
  const { data: newReleasesData } = useSuspenseQuery(newReleasesQO);
  const { data: trendingData } = useSuspenseQuery(trendingQO);
  const { data: topArtistsData } = useSuspenseQuery(topArtistsQO);
  const { data: recentAlbumsData } = useSuspenseQuery(recentAlbumsQO);
  const { data: playlistsData } = useSuspenseQuery(playlistsQO);
  const { data: genresData } = useSuspenseQuery(genresQO);
  const { data: topSongsByGenresData } = useSuspenseQuery(topSongsByGenresQO);
  const { genre: activeGenre } = Route.useSearch();
  const setQueue = usePlayer((s) => s.setQueue);
  const { user } = useAuth();
  const forYouFn = useServerFn(getForYou);
  const { data: forYouData } = useQuery({
    queryKey: ["browse-for-you", user?.id],
    queryFn: () => forYouFn(),
    enabled: !!user && !activeGenre,
    staleTime: 5 * 60 * 1000,
  });
  const recentlyPlayedFn = useServerFn(getRecentlyPlayed);
  const { data: recentlyPlayedData } = useQuery({
    queryKey: ["recently-played", user?.id],
    queryFn: () => recentlyPlayedFn(),
    enabled: !!user && !activeGenre,
    staleTime: 60_000,
  });

  // Shape-guarded aliases (asArrayLenient): a list source that arrives as a
  // non-array (stale snapshot shape, transport envelope, corrupted cache)
  // renders as an empty shelf instead of crashing the page — the same
  // XVFLAL/4Y9EFV class, seen live on /browse as 1UZXQ1 ("p.map is not a
  // function" in the browse chunk).
  const featured = asArrayLenient(featuredData, "browse:featured") as typeof featuredData;
  const newReleases = asArrayLenient(newReleasesData, "browse:new-releases") as typeof newReleasesData;
  const trending = asArrayLenient(trendingData, "browse:trending") as typeof trendingData;
  const topArtists = asArrayLenient(topArtistsData, "browse:top-artists") as typeof topArtistsData;
  const recentAlbums = asArrayLenient(recentAlbumsData, "browse:recent-albums") as typeof recentAlbumsData;
  const playlists = asArrayLenient(playlistsData, "browse:playlists") as typeof playlistsData;
  const genres = asArrayLenient(genresData, "browse:genres") as typeof genresData;
  const topSongsByGenres = asArrayLenient(
    topSongsByGenresData,
    "browse:top-genre-songs",
  ) as typeof topSongsByGenresData;
  const recentlyPlayed = asArrayLenient(
    recentlyPlayedData,
    "browse:recently-played",
  ) as NonNullable<typeof recentlyPlayedData>;
  const forYouList = asArrayLenient(forYouData?.forYou, "browse:for-you");

  const empty =
    featured.length === 0 &&
    newReleases.length === 0 &&
    trending.length === 0 &&
    topArtists.length === 0 &&
    recentAlbums.length === 0;

  return (
    <div className="min-h-screen bg-background pb-24">
      <div className="lg:max-w-[calc(100vw-16rem)] lg:ml-auto px-4 md:px-6 py-6 md:py-8 space-y-10">
        <header className="flex items-end justify-between flex-wrap gap-4">
          <div>
            <h1 className="text-3xl md:text-4xl font-bold tracking-tight">Browse</h1>
            <p className="text-muted-foreground mt-1">
              New music, top charts, artists and moods — updated live from Wesu+.
            </p>
          </div>
          {genres.length > 0 && (
            <div className="flex gap-2 overflow-x-auto scrollbar-hide max-w-full">
              <Link
                to="/browse"
                search={{} as never}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  !activeGenre
                    ? "bg-primary text-primary-foreground"
                    : "bg-card border border-border text-muted-foreground hover:text-foreground hover:bg-accent"
                }`}
              >
                All
              </Link>
              {genres.slice(0, 10).map((g) => (
                <Link
                  key={g.genre}
                  to="/browse"
                  search={{ genre: g.genre } as never}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    activeGenre === g.genre
                      ? "bg-primary text-primary-foreground"
                      : "bg-card border border-border text-muted-foreground hover:text-foreground hover:bg-accent"
                  }`}
                >
                  {g.genre}
                </Link>
              ))}
            </div>
          )}
        </header>

        {activeGenre ? (
          <GenreView genre={activeGenre} />
        ) : (
          <>
            {user && recentlyPlayed && recentlyPlayed.length > 0 && (
              <HorizontalShelf title="Jump back in" showAllLink="/library">
                <div className="grid grid-flow-col auto-cols-[9rem] md:auto-cols-[11rem] gap-4 min-w-max">
                  {recentlyPlayed.map((s: any) => (
                    <TrackCard key={s.id} song={s} />
                  ))}
                </div>
              </HorizontalShelf>
            )}

            {user && forYouList.length > 0 && (
              <HorizontalShelf title="Songs You Might Like" showAllLink="/library">
                <div className="grid grid-flow-col auto-cols-[9rem] md:auto-cols-[11rem] gap-4 min-w-max">
                  {forYouList.map((s: any) => (
                    <TrackCard key={s.id} song={s} />
                  ))}
                </div>
              </HorizontalShelf>
            )}

            {featured.length > 0 && (
              <HorizontalShelf title="Must-Have Albums" showAllLink="/must-have">
                <div className="grid grid-flow-col auto-cols-[10rem] md:auto-cols-[12rem] gap-4 min-w-max">
                  {featured.map((al) => (
                    <AlbumTile key={al.id} album={al} />
                  ))}
                </div>
              </HorizontalShelf>
            )}

            {newReleases.length > 0 && (
              <HorizontalShelf title="New Music" showAllLink="/new-music">
                <div className="grid grid-flow-col auto-cols-[9rem] md:auto-cols-[11rem] gap-4 min-w-max">
                  {newReleases.map((s) => (
                    <TrackCard key={s.id} song={s} />
                  ))}
                </div>
              </HorizontalShelf>
            )}

            {genres.length > 0 && (
              <section>
                <div className="flex items-center justify-between mb-4 px-2">
                  <h2 className="text-2xl font-bold tracking-tight">Categories</h2>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                  {genres.slice(0, 12).map((g, i) => (
                    <GenreTile key={g.genre} genre={g.genre} index={i} />
                  ))}
                </div>
              </section>
            )}

            {topSongsByGenres.map(
              ({ genre, songs }) => {
                // Per-genre bucket gets the same guard: a non-array bucket
                // must render as an absent shelf, not crash the page.
                const bucket = asArrayLenient(
                  songs,
                  `browse:genre-bucket-${genre}`,
                ) as NonNullable<typeof songs>;
                return bucket.length > 0 ? (
                  <HorizontalShelf
                    key={genre}
                    title={`Top 10 ${genre}`}
                    showAllLink="/browse"
                    showAllSearch={{ genre }}
                  >
                    <div className="grid grid-flow-col auto-cols-[9rem] md:auto-cols-[11rem] gap-4 min-w-max">
                      {bucket.map((s) => (
                        <TrackCard key={s.id} song={s} />
                      ))}
                    </div>
                  </HorizontalShelf>
                ) : null;
              },
            )}

            {topArtists.length > 0 && (
              <HorizontalShelf title="Artists You Should Know" showAllLink="/artists">
                <div className="grid grid-flow-col auto-cols-[8rem] md:auto-cols-[10rem] gap-4 min-w-max">
                  {topArtists.map((a) => (
                    <ArtistTile key={a.id} artist={a} />
                  ))}
                </div>
              </HorizontalShelf>
            )}

            {trending.length > 0 && (
              <section>
                <div className="flex items-center justify-between mb-4 px-2">
                  <h2 className="text-2xl font-bold tracking-tight">Hot Tracks</h2>
                  <Link
                    to="/hot-tracks"
                    className="text-sm text-primary hover:text-primary/80 font-medium cursor-pointer"
                  >
                    See All
                  </Link>
                </div>
                <div className="grid gap-x-6 gap-y-1 md:grid-cols-2">
                  {trending.map((s, i) => (
                    <TrackListRow
                      key={s.id}
                      index={i + 1}
                      song={s}
                      onPlay={() =>
                        setQueue(
                          trending.map((t: any) => ({
                            id: t.id,
                            title: t.title,
                            artistName: (t.artist as { name?: string } | null)?.name ?? "Unknown",
                            coverUrl: t.cover_url,
                            durationSeconds: t.duration,
                            price: (t as any).price,
                          })),
                          i,
                        )
                      }
                    />
                  ))}
                </div>
              </section>
            )}

            {recentAlbums.length > 0 && (
              <HorizontalShelf title="Recently Added Albums" showAllLink="/recently-added">
                <div className="grid grid-flow-col auto-cols-[9rem] md:auto-cols-[11rem] gap-4 min-w-max">
                  {recentAlbums.map((al) => (
                    <AlbumTile key={al.id} album={al} />
                  ))}
                </div>
              </HorizontalShelf>
            )}

            {playlists.length > 0 && (
              <HorizontalShelf title="Editorial Playlists" showAllLink="/playlists">
                <div className="grid grid-flow-col auto-cols-[9rem] md:auto-cols-[11rem] gap-4 min-w-max">
                  {playlists.map((p) => (
                    <PlaylistTile key={p.id} playlist={p} />
                  ))}
                </div>
              </HorizontalShelf>
            )}
          </>
        )}

        {empty && !activeGenre && (
          <p className="text-center text-muted-foreground py-12">No music yet. Check back soon.</p>
        )}
      </div>
    </div>
  );
}

function GenreView({ genre }: { genre: string }) {
  const { data: songsData } = useSuspenseQuery(genreSongsQO(genre));
  const songs = asArrayLenient(songsData, `browse:genre-songs-${genre}`) as typeof songsData;
  if (songs.length === 0) {
    return <p className="text-center text-muted-foreground py-12">No {genre} songs yet.</p>;
  }
  return (
    <section>
      <div className="flex items-center justify-between mb-4 px-2">
        <h2 className="text-2xl font-bold tracking-tight">{genre}</h2>
        <span className="text-sm text-muted-foreground">
          {songs.length} track{songs.length === 1 ? "" : "s"}
        </span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
        {songs.map((s) => (
          <TrackCard key={s.id} song={s} />
        ))}
      </div>
    </section>
  );
}

function TrackListRow({
  index,
  song,
  onPlay,
}: {
  index: number;
  song: {
    id: string;
    title: string;
    cover_url: string | null;
    play_count?: number | null;
    price?: number | null;
    artist?: { id: string; name: string } | null;
  };
  onPlay: () => void;
}) {
  return (
    <div className="w-full flex items-center gap-4 p-2 rounded-lg hover:bg-white/5 transition-colors group">
      <span className="w-6 text-sm text-muted-foreground tabular-nums">{index}</span>
      <button
        onClick={onPlay}
        className="shrink-0 cursor-pointer"
        aria-label={`Play ${song.title}`}
      >
        <StorageImage
          bucket="album-art"
          path={song.cover_url}
          alt={song.title}
          className="size-11 rounded-md overflow-hidden bg-card object-cover"
        />
      </button>
      <div className="flex-1 min-w-0">
        <button onClick={onPlay} className="text-left w-full cursor-pointer">
          <p className="text-sm font-semibold truncate">{song.title}</p>
        </button>
        {song.artist?.id ? (
          <Link
            to="/artists/$id"
            params={{ id: song.artist.id }}
            className="text-xs text-muted-foreground truncate hover:text-foreground hover:underline cursor-pointer"
          >
            {song.artist.name}
          </Link>
        ) : (
          <p className="text-xs text-muted-foreground truncate">Unknown</p>
        )}
      </div>
      <span className="text-xs text-muted-foreground hidden sm:inline">
        {(song.play_count ?? 0).toLocaleString()} plays
      </span>
      <DownloadButton
        songId={song.id}
        title={song.title}
        coverUrl={song.cover_url}
        artistName={song.artist?.name ?? "Unknown artist"}
      />
      <ShareMenu
        songId={song.id}
        songTitle={song.title}
        coverUrl={song.cover_url}
        artistId={song.artist?.id}
        artistName={song.artist?.name}
        type="song"
      />
    </div>
  );
}
