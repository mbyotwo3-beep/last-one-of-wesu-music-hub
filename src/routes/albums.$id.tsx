import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { routeErrorComponent } from "@/components/RouteError";
import { queryOptions } from "@tanstack/react-query";
import { albumSellablePrice, getAlbumWithSongs } from "@/lib/music.functions";
import { useOfflineList } from "@/hooks/use-offline-list";
import { isOfflineTransportFailure, isRedirect } from "@/lib/loader-graceful";
import { usePreviewWarm } from "@/hooks/use-preview-warm";
import { StorageImage } from "@/components/StorageImage";
import { usePlayer } from "@/stores/player";
import { useCurrency } from "@/stores/currency";
import { Play, Pause, Shuffle, ShoppingBag, Heart, Clock, ArrowLeft } from "lucide-react";
import { DownloadButton } from "@/components/DownloadButton";
import { ShareMenu } from "@/components/ShareMenu";
import { useSavedTrack } from "@/hooks/use-saved-track";
import { toast } from "sonner";
import { isUuid } from "@/lib/route-params";

type AlbumPayload = Awaited<ReturnType<typeof getAlbumWithSongs>>;

/**
 * The album query, as plain values rather than a queryOptions() object.
 *
 * queryOptions() attaches TanStack's data-tag symbols, and useOfflineList takes
 * a plain {queryKey, queryFn} — passing the tagged object through made the two
 * incompatible. Reusing the same key and function here keeps the loader and the
 * component reading one cache entry, which is the point: the snapshot the
 * component falls back to offline IS the entry the loader primed.
 */
// Mutable, not `as const`: useOfflineList's queryKey is a plain unknown[], and
// a readonly tuple is not assignable to it.
const albumKey = (id: string) => ["album", id];
const albumFn = (id: string) => getAlbumWithSongs({ data: { id } });

const albumQO = (id: string) =>
  queryOptions({
    queryKey: albumKey(id),
    queryFn: () => albumFn(id),
    staleTime: 5 * 60 * 1000,
  });

export const Route = createFileRoute("/albums/$id")({
  loader: async ({ context, params }) => {
    // Reject a malformed id before it reaches the uuid column, which would
    // otherwise 500 with a raw Postgres error.
    if (!isUuid(params.id)) throw notFound();

    try {
      const data = await context.queryClient.ensureQueryData(albumQO(params.id));
      if (!data.album) throw notFound();
      return data;
    } catch (err) {
      // notFound() is a redirect, not a failure. It must not be mistaken for a
      // network problem and downgraded into an offline page.
      if (isRedirect(err)) throw err;
      // ensureQueryData REJECTS on failure — it never returns an error field.
      // That matters here: the original code let the rejection escape, and the
      // router's notFoundComponent then told the listener "Album not found" for
      // an album they had PAID FOR, purely because they lost signal. Worse than
      // an error message — it claims their purchase does not exist.
      //
      // So a transport failure is separated from a genuine missing record. A
      // server that answered and returned no album still throws notFound below;
      // only the offline case returns a marker, and the component reads its own
      // cached snapshot.
      if (isOfflineTransportFailure(err)) {
        return { album: null, offline: true as const };
      }
      throw err;
    }
  },
  head: ({ loaderData, params }) => ({
    meta: [
      { title: `${loaderData?.album?.title ?? "Album"} — Wesu+` },
      {
        name: "description",
        content: `Listen to ${loaderData?.album?.title ?? "this album"} on Wesu+.`,
      },
      { property: "og:type", content: "music.album" },
      { property: "og:title", content: `${loaderData?.album?.title ?? "Album"} — Wesu+` },
      {
        property: "og:url",
        content: `https://www.wesuplus.com/albums/${encodeURIComponent(params.id)}`,
      },
    ],
    links: [
      {
        rel: "canonical",
        href: `https://www.wesuplus.com/albums/${encodeURIComponent(params.id)}`,
      },
    ],
  }),
  component: AlbumPage,
  errorComponent: routeErrorComponent(),
  notFoundComponent: () => <div className="p-12 text-center">Album not found.</div>,
});

function formatDuration(seconds?: number | null) {
  if (!seconds || seconds <= 0) return "--:--";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatTotalRuntime(seconds: number) {
  if (!seconds) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h} hr ${m} min`;
  return `${m} min`;
}

interface SongRowProps {
  song: any;
  index: number;
  artist: { id: string; name: string; avatar_url?: string | null } | null;
  albumTracks: any[];
  albumId: string;
  coverUrl: string | null;
  currentTrackId: string | undefined;
  playing: boolean;
  onPlaySong: (song: any, index: number) => void;
}

function SongRow({
  song: s,
  index: i,
  artist,
  albumTracks: _albumTracks,
  albumId,
  coverUrl,
  currentTrackId,
  playing,
  onPlaySong,
}: SongRowProps) {
  const { isSaved, toggle } = useSavedTrack(s.id);
  const formatPrice = useCurrency((s) => s.formatPrice);
  const isCurrentTrack = currentTrackId === s.id;
  const isPlayingThisTrack = playing && isCurrentTrack;

  return (
    <div
      className={`w-full flex items-center gap-3 sm:gap-4 px-3 py-2.5 rounded-xl transition-all group cursor-pointer ${
        isCurrentTrack ? "bg-primary/10 text-primary" : "hover:bg-accent/40 text-foreground"
      }`}
      onClick={() => onPlaySong(s, i)}
    >
      {/* Index or Play / Pause state */}
      <div className="w-8 shrink-0 flex items-center justify-center">
        {isPlayingThisTrack ? (
          <div className="flex items-center gap-0.5">
            <span className="w-1 h-3.5 bg-primary rounded-full animate-pulse" />
            <span className="w-1 h-5 bg-primary rounded-full animate-pulse delay-75" />
            <span className="w-1 h-2.5 bg-primary rounded-full animate-pulse delay-150" />
          </div>
        ) : isCurrentTrack ? (
          <Play className="size-4 fill-current text-primary" />
        ) : (
          <>
            <span className="text-xs font-semibold text-muted-foreground group-hover:hidden">
              {i + 1}
            </span>
            <Play className="size-4 fill-current hidden group-hover:block text-foreground" />
          </>
        )}
      </div>

      {/* Song title & Artist name */}
      <div className="flex-1 min-w-0">
        <p
          className={`font-semibold text-sm truncate ${isCurrentTrack ? "text-primary" : "text-foreground"}`}
        >
          {s.title}
        </p>
        {artist && (
          <p className="text-xs text-muted-foreground truncate sm:hidden">{artist.name}</p>
        )}
      </div>

      {/* Duration */}
      <span className="text-xs font-mono text-muted-foreground shrink-0 hidden sm:inline-block">
        {formatDuration(s.duration)}
      </span>

      {/* Actions */}
      <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
        {Number(s.price ?? 0) > 0 && (
          <span className="text-xs font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full mr-1">
            {formatPrice(s.price)}
          </span>
        )}

        <DownloadButton
          songId={s.id}
          title={s.title}
          artistName={artist?.name}
          coverUrl={coverUrl}
        />

        <button
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
          className={`p-1.5 rounded-full transition-colors cursor-pointer ${
            isSaved
              ? "text-red-500 hover:text-red-600"
              : "text-muted-foreground hover:text-foreground opacity-0 group-hover:opacity-100 max-sm:opacity-100 focus-visible:opacity-100"
          }`}
          title={isSaved ? "Remove from Liked Songs" : "Add to Liked Songs"}
          aria-label={isSaved ? "Remove from Liked Songs" : "Add to Liked Songs"}
        >
          <Heart className={`size-4 ${isSaved ? "fill-current" : ""}`} />
        </button>

        <ShareMenu
          songId={s.id}
          songTitle={s.title}
          coverUrl={coverUrl}
          albumId={albumId}
          artistId={artist?.id}
          artistName={artist?.name}
          type="song"
          className="relative z-20 opacity-0 group-hover:opacity-100 max-sm:opacity-100 focus-within:opacity-100 transition-opacity"
        />
      </div>
    </div>
  );
}

function AlbumPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  // NOT useSuspenseQuery. Suspense has no offline branch: with the data off the
  // fetch rejects and the component throws into the route error boundary, so the
  // listener got an error page instead of their album. useOfflineList falls back
  // to the last snapshot, which is the whole point of the cached shell.
  const { data } = useOfflineList(`album:${id}`, {
    queryKey: albumKey(id),
    queryFn: () => albumFn(id),
    staleTime: 5 * 60 * 1000,
    // Shape: { album, songs } — object, not a list (see objectData docs).
    objectData: true,
    // The loader's serialized result seeds the first paint so the client
    // renders the same markup the server did; without it a first visit
    // painted the "can't show this album" branch inside server content.
    initialData: Route.useLoaderData(),
  });

  // Warm the preview URLs for the first tracks, so tapping one starts playing
  // instead of pausing on a spinner.
  //
  // ABOVE the `if (!data?.album)` return below, deliberately. A hook placed
  // after an early return is skipped on that render and called on the next, and
  // React throws "rendered fewer hooks than expected". That crash was found and
  // fixed once in this file already; it is easy to walk straight back into.
  //
  // data?.songs ?? [] keeps it safe: an empty list warms nothing rather than
  // throwing.
  usePreviewWarm(data?.songs ?? [], 6);
  const setQueue = usePlayer((s) => s.setQueue);
  const togglePlay = usePlayer((s) => s.togglePlay);
  const playing = usePlayer((s) => s.playing);
  const currentTrackId = usePlayer((s) => s.track?.id);
  const formatPrice = useCurrency((s) => s.formatPrice);

  // Offline with no snapshot of this album: say so plainly. The alternative —
  // "Album not found" — tells someone their purchase vanished because they lost
  // signal, which is both false and alarming.
  if (!data?.album) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16 text-center">
        <p className="text-lg font-semibold mb-2">Can&apos;t show this album right now</p>
        <p className="text-muted-foreground text-sm mb-6">
          You&apos;re offline and this album isn&apos;t saved on this device. Your downloads still
          play — reconnect to browse the full catalogue. Nothing has been removed from your account.
        </p>
        <button
          onClick={() => navigate({ to: "/downloads" })}
          className="px-5 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold cursor-pointer"
        >
          Go to downloads
        </button>
      </div>
    );
  }

  const album = data.album;
  const artist =
    (album as { artist?: { id: string; name: string; avatar_url?: string | null } | null })
      .artist ?? null;

  const albumTracks = data.songs.map((s) => ({
    id: s.id,
    title: s.title,
    artistName: artist?.name ?? "Unknown",
    coverUrl: album.cover_url,
    durationSeconds: s.duration,
    price: (s as any).price ?? 0,
  }));

  const isAlbumPlaying = playing && data.songs.some((s) => s.id === currentTrackId);
  const totalDuration = data.songs.reduce((acc, s) => acc + (s.duration || 0), 0);

  const playFirst = async () => {
    const first = data.songs[0];
    if (!first) return;

    // Toggle when the album is already playing (button shows Pause).
    if (isAlbumPlaying) {
      togglePlay();
      return;
    }
    // Single setQueue — the PlayerBar engine resolves preview vs full
    // audio itself (and announces previews). Setting isPreview here would
    // flash a wrong "Previewing" toast for entitled owners.
    // (The old setTrack()+setQueue() pair raced and dropped price info.)
    setQueue(albumTracks, 0);
  };

  const playShuffle = async () => {
    if (data.songs.length === 0) return;
    // Fisher-Yates, not `sort(() => Math.random() - 0.5)`: that comparator is
    // measurably non-uniform. Also tell the store shuffle is on, or the
    // indicator on the player stays off while the order is random.
    const shuffled = [...albumTracks];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    setQueue(shuffled, 0);
    if (!usePlayer.getState().shuffle) usePlayer.getState().toggleShuffle();
  };

  const handlePlaySong = (song: any, index: number) => {
    if (currentTrackId === song.id) {
      togglePlay();
      return;
    }
    // Single setQueue — PlayerBar resolves preview vs full audio itself.
    setQueue(albumTracks, index);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-32">
      {/* Back navigation */}
      <button
        onClick={() => navigate({ to: "/albums" })}
        className="text-sm font-medium text-muted-foreground hover:text-foreground mb-6 inline-flex items-center gap-1.5 cursor-pointer transition-colors group"
      >
        <ArrowLeft className="size-4 group-hover:-translate-x-0.5 transition-transform" /> Back to
        Albums
      </button>

      {/* Apple Music 2-Column Layout on Desktop */}
      <div className="flex flex-col lg:flex-row items-center lg:items-start gap-8 lg:gap-12">
        {/* Left Column: Sticky Cover & Album Meta */}
        <div className="w-full max-w-sm lg:w-80 lg:shrink-0 lg:sticky lg:top-8 flex flex-col items-center lg:items-start text-center lg:text-left">
          {/* Cover Art with subtle ambient glow shadow */}
          <div className="relative w-60 h-60 sm:w-72 sm:h-72 lg:w-80 lg:h-80 rounded-2xl overflow-hidden shadow-2xl shadow-primary/20 bg-card ring-1 ring-border/50 mb-6 shrink-0">
            <StorageImage
              bucket="album-art"
              path={album.cover_url}
              alt={album.title}
              className="w-full h-full object-cover"
            />
          </div>

          {/* Badge & Title */}
          <p className="text-xs uppercase tracking-widest font-bold text-primary mb-1.5">Album</p>
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black text-foreground tracking-tight mb-2 break-words leading-tight">
            {album.title}
          </h1>

          {/* Artist link */}
          {artist && (
            <Link
              to="/artists/$id"
              params={{ id: artist.id }}
              className="text-base sm:text-lg font-semibold text-foreground/90 hover:text-primary transition-colors mb-2 inline-block"
            >
              {artist.name}
            </Link>
          )}

          {/* Metadata */}
          <p className="text-xs text-muted-foreground font-medium mb-6">
            {data.songs.length} {data.songs.length === 1 ? "song" : "songs"}
            {totalDuration > 0 ? ` • ${formatTotalRuntime(totalDuration)}` : ""}
            {album.release_date ? ` • ${new Date(album.release_date).getFullYear()}` : ""}
            {/* State the release price even when it is derived from the tracks,
                so the number here matches the shelf tile and the checkout. */}
            {Number(album.price ?? 0) <= 0 &&
              albumSellablePrice({ price: album.price, songs: data.songs }) > 0 &&
              ` • ${formatPrice(
                albumSellablePrice({ price: album.price, songs: data.songs }),
              )} the album`}
          </p>

          {/* Primary Action Buttons (Apple Music style) */}
          <div className="w-full flex flex-col gap-3">
            <div className="flex items-center gap-3 w-full">
              {/* Play All button */}
              <button
                onClick={playFirst}
                disabled={data.songs.length === 0}
                className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-6 rounded-full bg-primary text-primary-foreground font-semibold hover:brightness-110 active:scale-[0.98] transition-all shadow-md cursor-pointer disabled:opacity-40"
              >
                {isAlbumPlaying ? (
                  <>
                    <Pause className="size-4 fill-current" /> Pause
                  </>
                ) : (
                  <>
                    <Play className="size-4 fill-current ml-0.5" /> Play
                  </>
                )}
              </button>

              {/* Shuffle button */}
              <button
                onClick={playShuffle}
                disabled={data.songs.length === 0}
                className="inline-flex items-center justify-center gap-2 py-3 px-4 rounded-full bg-secondary hover:bg-accent text-foreground font-medium border border-border transition-colors cursor-pointer disabled:opacity-40"
                title="Shuffle"
                aria-label="Shuffle album"
              >
                <Shuffle className="size-4" />
              </button>

              {/* Add to Queue button */}
              <button
                onClick={() => {
                  if (data.songs.length === 0) return;
                  // Reuse albumTracks: it carries `price`, which the inline
                  // copy did not, so an album queued this way lost the price
                  // and the Buy banner for those tracks.
                  albumTracks.forEach((track) => usePlayer.getState().addToQueue(track));
                  toast.success(`Added ${data.songs.length} songs to queue`);
                }}
                disabled={data.songs.length === 0}
                className="inline-flex items-center justify-center gap-2 py-3 px-4 rounded-full bg-secondary hover:bg-accent text-foreground font-medium border border-border transition-colors cursor-pointer disabled:opacity-40"
                title="Add to queue"
                aria-label="Add to queue"
              >
                <Clock className="size-4" />
              </button>

              {/* Share */}
              <ShareMenu
                albumId={album.id}
                albumTitle={album.title}
                artistId={artist?.id}
                artistName={artist?.name}
                type="album"
                className="p-3 rounded-full bg-secondary border border-border hover:bg-accent text-foreground transition-colors cursor-pointer"
              />
            </div>

            {/* Buy Album button if priced. The gate and the label must use the same
                sellable-price rule as the shelf and the checkout — gating on the
                raw `album.price` column hid the button entirely on an album
                whose price is derived from its tracks. getAlbumWithSongs returns
                tracks as a sibling array, so they are passed in explicitly. */}
            {albumSellablePrice({ price: album.price, songs: data.songs }) > 0 && (
              <Link
                to="/checkout"
                search={{ item: "album", id: album.id }}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-6 rounded-full bg-secondary hover:bg-accent border border-border text-sm font-semibold transition-colors cursor-pointer"
              >
                <ShoppingBag className="size-4 text-primary" />
                Buy Album —{" "}
                {formatPrice(albumSellablePrice({ price: album.price, songs: data.songs }))}
              </Link>
            )}
          </div>
        </div>

        {/* Right Column: Tracklist */}
        <div className="flex-1 w-full min-w-0">
          {/* Table Header */}
          <div className="flex items-center gap-3 sm:gap-4 px-3 pb-3 mb-2 border-b border-border/60 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            <span className="w-8 text-center shrink-0">#</span>
            <span className="flex-1">Title</span>
            <span className="hidden sm:inline-block w-16 text-right shrink-0">
              <Clock className="size-3.5 inline mr-1" />
            </span>
            <span className="w-24 text-right shrink-0">Actions</span>
          </div>

          {/* Tracklist Rows */}
          {data.songs.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <p className="text-sm">No songs in this album yet.</p>
            </div>
          ) : (
            <div className="space-y-1">
              {data.songs.map((s, i) => (
                <SongRow
                  key={s.id}
                  song={s}
                  index={i}
                  artist={artist}
                  albumTracks={albumTracks}
                  albumId={id}
                  coverUrl={album.cover_url}
                  currentTrackId={currentTrackId}
                  playing={playing}
                  onPlaySong={handlePlaySong}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
