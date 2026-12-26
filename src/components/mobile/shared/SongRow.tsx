import { usePlayer } from "@/stores/player";
import { useIntentWarm } from "@/hooks/use-intent-warm";
import { Play, Pause, Download } from "lucide-react";
import { toast } from "sonner";
import { useOfflineItem } from "@/hooks/use-offline-availability";
import { CoverArt } from "@/components/CoverArt";
import { startWithAutoQueue } from "@/lib/auto-queue";
import { TrackLoading } from "@/components/TrackLoading";

interface SongRowProps {
  song: {
    id: string;
    title: string;
    artistName: string;
    coverUrl?: string | null;
    price?: number | null;
    durationSeconds?: number | null;
  };
}

/**
 * Reusable 44pt-height song list item for mobile screens.
 * Tapping calls setTrack from Zustand to begin playback.
 *
 * Feature: wesu-plus-completion
 */
export function SongRow({ song }: SongRowProps) {
  const togglePlay = usePlayer((s) => s.togglePlay);
  const playing = usePlayer((s) => s.playing);
  const currentTrack = usePlayer((s) => s.track);
  const isActive = currentTrack?.id === song.id;
  const { warm } = useIntentWarm();
  // Offline: the row stays browsable but greys out and refuses to play, exactly
  // as Spotify does. Dimming alone would be theatre — the tap has to stop too.
  const { dim, className: dimClass, props: dimProps } = useOfflineItem(song.id);

  // Resolve the signed preview URL as the finger lands, not after the click.
  // On a touch screen there is no hover, so pointerdown is the earliest signal
  // there is — and PlayerBar has already cleared the audio element by the time
  // the tap resolves.
  //
  // Skipped when dimmed: there is no network to resolve a signed URL against,
  // so the request would be certain to fail on every tap of an offline row.
  const warmThis = () => {
    if (dim) return;
    if (!isActive) void warm(song.id, song.price ?? undefined);
  };

  const isPlayingThisTrack = playing && isActive;
  const isLoadingThisTrack = usePlayer((s) => s.loadingTrackId === song.id && s.playing && !s.error);

  const handlePlay = () => {
    if (dim) {
      toast.info("Not downloaded", {
        description: "Download this song first to play it without a connection.",
      });
      return;
    }

    if (isActive) {
      togglePlay();
      return;
    }

    // Auto-queue: seed plays now; tail (downloads → liked → similar) fills in
    // the background so a one-song queue never strands Next/Prev.
    startWithAutoQueue(song);
  };

  return (
    <button
      onPointerDown={warmThis}
      onFocus={warmThis}
      onClick={handlePlay}
      className={`w-full flex items-center gap-3 px-4 py-2 min-h-[44px] text-left transition-colors hover:bg-white/5 active:bg-white/10 ${dimClass} ${
        isActive ? "bg-primary/10" : ""
      }`}
      aria-pressed={isActive}
      aria-busy={isLoadingThisTrack || undefined}
      aria-label={isLoadingThisTrack ? `Loading ${song.title} — tap to pause` : undefined}
      aria-disabled={dim ? true : undefined}
      {...dimProps}
    >
      <CoverArt
        bucket="album-art"
        path={song.coverUrl}
        alt={song.title}
        className="size-10 rounded-md shrink-0"
      />
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-medium truncate ${isActive ? "text-primary" : ""}`}>
          {song.title}
        </p>
        {isLoadingThisTrack ? <TrackLoading label /> : <p className="text-xs text-muted-foreground truncate">{song.artistName}</p>}
      </div>
      {song.price != null && (
        <span className="text-xs font-semibold text-primary shrink-0">
          {song.price > 0 ? `K${Number(song.price).toFixed(2)}` : "Free"}
        </span>
      )}
      <div className="shrink-0 w-8 flex justify-center">
        {dim ? (
          <Download className="size-4 text-muted-foreground" />
        ) : isLoadingThisTrack ? (
          <TrackLoading />
        ) : isPlayingThisTrack ? (
          <Pause className="size-4 text-primary" />
        ) : (
          <Play className="size-4 text-muted-foreground" />
        )}
      </div>
    </button>
  );
}
