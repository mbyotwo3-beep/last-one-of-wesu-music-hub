import { Link, useNavigate } from "@tanstack/react-router";
import { Play, Pause, Heart, Download } from "lucide-react";
import { usePlayer } from "@/stores/player";
import { useIntentWarm } from "@/hooks/use-intent-warm";
import { StorageImage } from "@/components/StorageImage";
import { useSavedTrack } from "@/hooks/use-saved-track";
import { useSavedAlbum } from "@/hooks/use-saved-album";
import { useAuth } from "@/hooks/use-auth";
import { PriceTag } from "@/components/PriceTag";
import { DownloadButton } from "@/components/DownloadButton";
import { useOfflineItem } from "@/hooks/use-offline-availability";
import { toast } from "sonner";
import { CoverArt } from "@/components/CoverArt";
import { ShareMenu } from "@/components/ShareMenu";
import { PlaylistCover } from "@/components/PlaylistCover";
import { startWithAutoQueue } from "@/lib/auto-queue";
import { TrackLoading } from "@/components/TrackLoading";

type Artist = { id: string; name: string } | null | undefined;

export interface TrackCardSong {
  id: string;
  title: string;
  cover_url: string | null;
  duration?: number | null;
  artist?: Artist;
  album_id?: string | null;
  price?: number | null;
}

/** Cover-first tile for New Music / Made For You style shelves. */
export function TrackCard({ song }: { song: TrackCardSong }) {
  const { warm } = useIntentWarm();
  const isActive = usePlayer((s) => s.track?.id) === song.id;
  // Offline: the shelf stays full — hiding it would leave a blank screen with no
  // explanation — but unavailable covers grey out and refuse the tap.
  const { dim, className: dimClass, props: dimProps } = useOfflineItem(song.id);

  // Warm the signed preview URL as the pointer arrives, so tapping this card
  // does not start from silence. See hooks/use-intent-warm for why this is on
  // intent rather than on the whole visible list.
  const warmThis = () => {
    if (dim) return;
    if (!isActive) void warm(song.id, song.price ?? undefined);
  };
  const togglePlay = usePlayer((s) => s.togglePlay);
  const playing = usePlayer((s) => s.playing);
  const currentTrackId = usePlayer((s) => s.track?.id);
  const artistName = song.artist?.name ?? "Unknown";
  const { user } = useAuth();
  const { isSaved, toggle } = useSavedTrack(song.id);
  const navigate = useNavigate();

  const isCurrentTrack = currentTrackId === song.id;
  const isPlayingThisTrack = playing && isCurrentTrack;
  const isLoadingThisTrack = usePlayer((s) => s.loadingTrackId === song.id && s.playing && !s.error);

  const handleSave = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!user) {
      const currentPath = window.location.pathname + window.location.search;
      navigate({
        to: "/auth",
        search: { redirect: currentPath, action: "save", itemId: song.id, itemType: "song" },
      });
      return;
    }
    toggle();
  };

  const handlePlay = (e?: React.MouseEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    if (dim) {
      toast.info("Not downloaded", {
        description: "Download this song first to play it without a connection.",
      });
      return;
    }
    if (isCurrentTrack) {
      togglePlay();
      return;
    }
    // Start this track now, then let auto-queue fill in what plays next
    // (downloads → liked → similar) in the background — a lone-track queue
    // stranded every skip and the queue screen after playing from a shelf.
    startWithAutoQueue({
      id: song.id,
      title: song.title,
      artistName,
      coverUrl: song.cover_url,
      durationSeconds: song.duration ?? undefined,
      price: song.price ?? undefined,
    });
  };

  return (
    <div className={`group text-left w-full relative ${dimClass}`} {...dimProps}>
      {/* Cover Image & Play Button Overlay */}
      <div
        onPointerDown={warmThis}
        onFocus={warmThis}
        onClick={handlePlay}
        className="relative block w-full aspect-square rounded-xl overflow-hidden bg-card ring-1 ring-white/5 cursor-pointer group-hover:scale-[1.02] transition-transform"
      >
        <CoverArt
          bucket="album-art"
          path={song.cover_url}
          alt={song.title}
          className="w-full h-full"
        />
        <div
          className={`absolute inset-0 bg-black/40 ${isPlayingThisTrack || isLoadingThisTrack ? "opacity-100" : "opacity-0 group-hover:opacity-100"} transition-opacity flex items-end justify-end p-2`}
        >
          <button
            type="button"
            onPointerDown={warmThis}
            onFocus={warmThis}
            onClick={handlePlay}
            aria-label={dim ? `Not downloaded — ${song.title}` : isLoadingThisTrack ? `Loading ${song.title} — tap to pause` : isPlayingThisTrack ? `Pause ${song.title}` : `Play ${song.title}`}
            aria-busy={isLoadingThisTrack || undefined}
            className="size-11 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-transform cursor-pointer"
          >
            {dim ? (
              <Download className="size-4" />
            ) : isLoadingThisTrack ? (
              <TrackLoading />
            ) : isPlayingThisTrack ? (
              <Pause className="size-4 fill-current" />
            ) : (
              <Play className="size-4 fill-current ml-0.5" />
            )}
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={handleSave}
        aria-label={isSaved ? "Unsave track" : "Save track"}
        title={user ? undefined : "Sign in to save tracks"}
        className="absolute top-2 right-2 p-1.5 rounded-full bg-black/60 opacity-0 group-hover:opacity-100 focus:opacity-100 max-sm:opacity-100 transition-opacity hover:scale-110 cursor-pointer z-10"
      >
        <Heart className={`size-4 ${isSaved ? "fill-primary text-primary" : "text-white"}`} />
      </button>

      <div className="flex items-center justify-between gap-2 mt-2">
        <div className="flex-1 min-w-0">
          <Link
            to="/songs/$id"
            params={{ id: song.id }}
            className="text-sm font-semibold truncate hover:text-primary transition-colors block hover:underline"
          >
            {song.title}
          </Link>
          {song.price != null ? (
            <div className="mt-0.5">
              <PriceTag price={song.price} />
            </div>
          ) : null}
          {song.artist?.id ? (
            <Link
              to="/artists/$id"
              params={{ id: song.artist.id }}
              className="text-xs text-muted-foreground truncate hover:text-foreground hover:underline block cursor-pointer"
            >
              {artistName}
            </Link>
          ) : (
            <p className="text-xs text-muted-foreground truncate">{artistName}</p>
          )}
        </div>
        <div className="relative z-10 flex shrink-0 items-center gap-1">
          {/* Always rendered: DownloadButton already routes anonymous taps to
              sign-in, and hiding it removed the only buy/download signal for
              signed-out listeners — the ones who make up most of first visits. */}
          <DownloadButton
            songId={song.id}
            label="Download"
            title={song.title}
            artistName={artistName}
            coverUrl={song.cover_url}
          />
          <ShareMenu
            songId={song.id}
            songTitle={song.title}
            coverUrl={song.cover_url}
            artistId={song.artist?.id}
            artistName={artistName}
            albumId={song.album_id ?? undefined}
            type="song"
            icon="more"
            className="relative z-20"
          />
        </div>
      </div>
    </div>
  );
}

export interface AlbumTileData {
  id: string;
  title: string;
  cover_url: string | null;
  artist?: Artist;
}

export function AlbumTile({ album }: { album: AlbumTileData }) {
  const { user } = useAuth();
  const { isSaved, toggle } = useSavedAlbum(album.id);
  const navigate = useNavigate();

  const handleSave = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) {
      const currentPath = window.location.pathname + window.location.search;
      navigate({
        to: "/auth",
        search: { redirect: currentPath, action: "save", itemId: album.id, itemType: "album" },
      });
      return;
    }
    toggle();
  };

  return (
    <div className="group text-left w-full relative cursor-pointer">
      <Link to="/albums/$id" params={{ id: album.id }} className="block cursor-pointer">
        <StorageImage
          bucket="album-art"
          path={album.cover_url}
          alt={album.title}
          className="aspect-square w-full rounded-xl overflow-hidden bg-card ring-1 ring-white/5 object-cover transition-transform group-hover:scale-[1.02]"
        />
        <p className="mt-2 text-sm font-semibold truncate group-hover:text-primary transition-colors">
          {album.title}
        </p>
      </Link>
      <div className="absolute top-2 right-2 flex gap-1">
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            handleSave(e);
          }}
          aria-label={isSaved ? "Unsave album" : "Save album"}
          title={user ? undefined : "Sign in to save albums"}
          className="p-1.5 rounded-full bg-black/60 opacity-0 group-hover:opacity-100 focus:opacity-100 max-sm:opacity-100 transition-opacity hover:scale-110 cursor-pointer"
        >
          <Heart className={`size-4 ${isSaved ? "fill-primary text-primary" : "text-white"}`} />
        </button>
        <ShareMenu
          albumId={album.id}
          albumTitle={album.title}
          artistId={album.artist?.id}
          artistName={album.artist?.name}
          type="album"
          icon="more"
          className="opacity-0 group-hover:opacity-100 focus:opacity-100 max-sm:opacity-100 transition-opacity p-1.5 rounded-full bg-black/60 hover:scale-110 cursor-pointer relative z-20"
        />
      </div>
      {album.artist?.id ? (
        <Link
          to="/artists/$id"
          params={{ id: album.artist.id }}
          className="text-xs text-muted-foreground truncate hover:text-foreground hover:underline block cursor-pointer"
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          {album.artist.name}
        </Link>
      ) : (
        <p className="text-xs text-muted-foreground truncate">Various</p>
      )}
    </div>
  );
}

export interface ArtistTileData {
  id: string;
  name: string;
  avatar_url?: string | null;
  genre?: string | null;
  verified?: boolean | null;
}

export function ArtistTile({ artist }: { artist: ArtistTileData }) {
  return (
    <div className="group text-center w-full relative cursor-pointer">
      <Link to="/artists/$id" params={{ id: artist.id }} className="block cursor-pointer">
        <StorageImage
          bucket="artist-images"
          path={artist.avatar_url ?? null}
          alt={artist.name}
          className="aspect-square w-full rounded-full overflow-hidden bg-card ring-1 ring-white/5 object-cover transition-transform group-hover:scale-[1.02]"
        />
        <p className="mt-2 text-sm font-semibold truncate group-hover:text-primary transition-colors">
          {artist.name}
        </p>
        <p className="text-xs text-muted-foreground truncate">{artist.genre ?? "Artist"}</p>
      </Link>
      <div className="absolute top-2 right-2">
        <ShareMenu
          artistId={artist.id}
          artistName={artist.name}
          type="artist"
          icon="more"
          className="opacity-0 group-hover:opacity-100 focus:opacity-100 max-sm:opacity-100 transition-opacity p-1.5 rounded-full bg-black/60 hover:scale-110 cursor-pointer relative z-20"
        />
      </div>
    </div>
  );
}

const GENRE_GRADIENTS: Record<string, string> = {
  default: "from-fuchsia-600 to-indigo-700",
};
const PALETTE = [
  "from-rose-500 to-orange-600",
  "from-amber-500 to-red-600",
  "from-emerald-500 to-teal-700",
  "from-sky-500 to-indigo-700",
  "from-fuchsia-600 to-purple-800",
  "from-lime-500 to-emerald-700",
  "from-cyan-500 to-blue-700",
  "from-pink-500 to-fuchsia-700",
];

export function GenreTile({ genre, index }: { genre: string; index: number }) {
  const gradient = GENRE_GRADIENTS[genre.toLowerCase()] ?? PALETTE[index % PALETTE.length];
  return (
    <Link
      to="/browse"
      search={{ genre } as never}
      className={`relative aspect-[16/10] rounded-xl overflow-hidden bg-gradient-to-br ${gradient} p-4 flex items-start cursor-pointer hover:scale-[1.02] transition-transform`}
    >
      <span className="text-white text-lg font-bold tracking-tight drop-shadow">{genre}</span>
    </Link>
  );
}

export interface PlaylistTileData {
  id: string;
  name: string;
  description?: string | null;
  cover_url?: string | null;
  /** Track count, so a tile can say "12 songs" instead of nothing. */
  track_count?: number;
  /** Cover paths for the 2x2 mosaic when the playlist has no own artwork. */
  mosaic?: string[];
}

export function PlaylistTile({ playlist }: { playlist: PlaylistTileData }) {
  const { id, name, description, cover_url, track_count, mosaic } = playlist;
  return (
    <div className="group text-left w-full relative cursor-pointer">
      <Link to="/playlists/$id" params={{ id }} className="block cursor-pointer">
        {/* PlaylistCover, not StorageImage: a playlist with no uploaded cover
            previously rendered as an empty grey square, which on a shelf of
            real artwork read as a broken image. */}
        <PlaylistCover
          covers={cover_url ? [cover_url] : (mosaic ?? [])}
          alt={name}
          className="aspect-square w-full rounded-xl ring-1 ring-white/5 transition-transform group-hover:scale-[1.02]"
        />
        <p className="mt-2 text-sm font-semibold truncate group-hover:text-primary transition-colors">
          {name}
        </p>
        {track_count ? (
          <p className="text-xs text-muted-foreground">
            {track_count} {track_count === 1 ? "song" : "songs"}
          </p>
        ) : description ? (
          <p className="text-xs text-muted-foreground line-clamp-2">{description}</p>
        ) : (
          <p className="text-xs text-muted-foreground">Playlist</p>
        )}
      </Link>
      <div className="absolute top-2 right-2">
        {/* `max-md:opacity-100`: a phone has no hover, so on the home shelf this
            was invisible but still tappable over the artwork. */}
        <ShareMenu
          playlistId={id}
          playlistName={name}
          type="playlist"
          icon="more"
          className="opacity-0 group-hover:opacity-100 focus:opacity-100 max-md:opacity-100 transition-opacity p-1.5 rounded-full bg-black/60 hover:scale-110 cursor-pointer relative z-20"
        />
      </div>
    </div>
  );
}
