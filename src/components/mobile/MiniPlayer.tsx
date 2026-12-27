import {
  Loader2,
  Pause,
  Play,
  SkipForward,
  SkipBack,
  Radio,
  AlertTriangle,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { usePlayer } from "@/stores/player";
import { StorageImage } from "@/components/StorageImage";
import { useTrackMeta } from "@/hooks/use-track-meta";
import { useEffect, useState } from "react";
import { TrackLoading } from "@/components/TrackLoading";
import { QueueIcon } from "@/components/QueueIcon";

/**
 * Persistent mini player rendered above BottomTabBar.
 * - Always visible when a track is loaded (cannot be dismissed)
 * - Thin progress bar at the very bottom of the bar
 * - Tap body → opens full NowPlayingSheet
 * - Play/Pause + Next/Prev on the right
 *
 * Feature: wesu-plus-completion
 */
export function MiniPlayer() {
  const track = usePlayer((s) => s.track);
  const playing = usePlayer((s) => s.playing);
  const progressSeconds = usePlayer((s) => s.progressSeconds);
  const togglePlay = usePlayer((s) => s.togglePlay);
  const skipNext = usePlayer((s) => s.skipNext);
  const skipPrev = usePlayer((s) => s.skipPrev);
  const openNowPlaying = usePlayer((s) => s.openNowPlaying);
  const isPreview = usePlayer((s) => s.isPreview);
  const error = usePlayer((s) => s.error);
  const retry = usePlayer((s) => s.retry);
  const exitSong = usePlayer((s) => s.exitSong);
  const queue = usePlayer((s) => s.queue);
  const queueIndex = usePlayer((s) => s.queueIndex);
  const [showQueue, setShowQueue] = useState(false);
  const { data: meta } = useTrackMeta(track?.id);
  const trackPrice: number = Number(meta?.price ?? 0);
  // This hook MUST sit above the `if (!track) return null` below. It was
  // declared after it (6d563da), so the hook count changed when the first
  // track loaded / a song was exited — React threw "Rendered more hooks
  // than during the previous render" and the root boundary took the app
  // down. MiniPlayer is mounted unconditionally in __root; a persisted
  // track masked it for returning listeners.
  const loadingTrackId = usePlayer((s) => s.loadingTrackId);

  // The queue overlay must not outlive the track: exiting a song and
  // starting another reopened the bar with the queue already expanded.
  useEffect(() => {
    if (!track) setShowQueue(false);
  }, [track]);

  if (!track) return null;

  // A track is allowed to be paused while its URL is still resolving. The
  // player starts in `playing=true`, so loading must never lock the pause
  // control once playback has been requested.
  const isLoading = playing && !error && (loadingTrackId === track.id || track.audioUrl === undefined);
  // Preview streams are capped at 15s; durations fill in from the engine
  // once media metadata loads (see setTrackDuration).
  const dur = isPreview ? 15 : (track.durationSeconds ?? 0);
  const progress = dur > 0 ? Math.min((progressSeconds / dur) * 100, 100) : 0;

  return (
    <div
      className="fixed bottom-16 inset-x-0 z-40"
      style={{ paddingBottom: "var(--safe-area-inset-bottom,env(safe-area-inset-bottom))" }}
    >
      {/* PlayerBar is hidden on phones (lg:block), so before this the only
          signal of a failed track on the APK was the play triangle flipping —
          no message anywhere. A retry + dismiss the listener can actually use. */}
      {error && (
        <div className="mx-2 mb-1 flex items-center gap-2 rounded-lg px-3 py-2 bg-red-500/15 border border-red-500/30">
          <AlertTriangle className="size-3.5 text-red-400 shrink-0" />
          <span className="text-[11px] text-red-300 leading-tight flex-1 min-w-0 truncate">
            {error}
          </span>
          <button
            type="button"
            onClick={retry}
            className="shrink-0 text-[11px] font-semibold text-red-200 px-2 py-1.5 rounded-full hover:bg-red-500/20 min-h-[32px]"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={exitSong}
            aria-label="Dismiss"
            className="shrink-0 text-[11px] font-semibold text-red-200/80 px-2 py-1.5 rounded-full hover:bg-red-500/20 min-h-[32px]"
          >
            ✕
          </button>
        </div>
      )}

      {isPreview && (
        <div className="mx-2 mb-1 flex items-center justify-between gap-2 rounded-lg px-3 py-1.5 bg-amber-500/15 border border-amber-500/30 text-[11px]">
          <span className="flex items-center gap-1.5 text-amber-400 font-medium">
            <Radio className="size-3" /> 15-second preview
          </span>
          {trackPrice > 0 && (
            <Link
              to="/checkout"
              search={{ item: "song", id: track.id }}
              className="font-semibold text-amber-300 hover:underline shrink-0 cursor-pointer"
            >
              Buy K{trackPrice.toFixed(0)}
            </Link>
          )}
        </div>
      )}

      {/* Queue overlay — above the bar so the tab bar never covers it */}
      {showQueue && (
        <div className="mx-2 mb-2 rounded-xl overflow-hidden bg-[#1c1c1e] border border-white/10 shadow-2xl max-h-80">
          <div className="p-4 border-b border-white/10">
            <h3 className="text-lg font-semibold text-white">Queue</h3>
          </div>
          {queue.length === 0 ? (
            <div className="p-8 text-center text-white/60">
              <p className="text-sm">Queue is empty</p>
            </div>
          ) : (
            <div className="p-2 space-y-1 overflow-y-auto max-h-60">
              {queue.map((queueTrack, index) => (
                <button
                  key={`${queueTrack.id}-${index}`}
                  onClick={() => {
                    usePlayer.getState().setQueue(queue, index);
                    setShowQueue(false);
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-white/10 transition-colors text-left"
                >
                  <StorageImage
                    bucket="album-art"
                    path={queueTrack.coverUrl}
                    alt={queueTrack.title}
                    className="size-8 rounded overflow-hidden bg-[#2c2c2e] shrink-0 object-cover"
                  />
                  <div className="flex-1 min-w-0 text-left">
                    <p
                      className={`text-sm font-medium truncate ${index === queueIndex ? "text-white" : "text-white/70"}`}
                    >
                      {queueTrack.title}
                    </p>
                    <p className="text-xs text-white/50 truncate">{queueTrack.artistName}</p>
                  </div>
                  {index === queueIndex && playing && (
                    <div className="flex items-center gap-0.5">
                      <div className="w-0.5 h-3 bg-white animate-pulse" />
                      <div className="w-0.5 h-3 bg-white animate-pulse delay-75" />
                      <div className="w-0.5 h-3 bg-white animate-pulse delay-150" />
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main bar */}
      <div
        className="mx-2 rounded-xl overflow-hidden bg-[#1c1c1e] border border-white/10 shadow-2xl"
      >
        <div className="w-full flex items-center gap-3 px-3 py-2.5">
          {/* Tap album art + info to open now playing */}
          <button
            type="button"
            onClick={openNowPlaying}
            aria-label="Open now playing"
            className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer hover:bg-white/5 rounded-lg transition-colors"
          >
            <StorageImage
              bucket="album-art"
              path={track.coverUrl}
              alt={track.title}
              loading="eager"
              width={80}
              height={80}
              className="size-10 rounded-lg overflow-hidden bg-[#2c2c2e] shrink-0 object-cover shadow-md"
            />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-white truncate leading-tight">
                {track.title}
              </p>
              {isLoading ? <TrackLoading label /> : <p className="text-xs text-white/60 truncate leading-tight mt-0.5">{track.artistName}</p>}
            </div>
          </button>

          {/* Controls */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={skipPrev}
              className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-white/80 hover:text-white active:scale-90 transition-all cursor-pointer rounded-full hover:bg-white/10"
              aria-label="Previous"
            >
              <SkipBack className="size-4 fill-white/80" />
            </button>

            <button
              type="button"
              onClick={togglePlay}
              className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-white hover:text-white/80 active:scale-90 transition-all cursor-pointer rounded-full hover:bg-white/10"
              aria-label={isLoading ? `Loading ${track.title} — tap to pause` : playing ? "Pause" : "Play"}
              aria-busy={isLoading || undefined}
            >
              {isLoading ? (
                <Loader2 className="size-5 animate-spin motion-reduce:animate-none" />
              ) : playing ? (
                <Pause className="size-5 fill-white" />
              ) : (
                <Play className="size-5 fill-white" />
              )}
            </button>

            <button
              type="button"
              onClick={skipNext}
              className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-white/80 hover:text-white active:scale-90 transition-all cursor-pointer rounded-full hover:bg-white/10"
              aria-label="Next"
            >
              <SkipForward className="size-4 fill-white/80" />
            </button>

            <button
              type="button"
              onClick={() => setShowQueue(!showQueue)}
              className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-white/80 hover:text-white active:scale-90 transition-all cursor-pointer rounded-full hover:bg-white/10"
              aria-label="Queue"
            >
              <QueueIcon className="size-5" />
            </button>
          </div>
        </div>

        {/* Thin progress bar at the very bottom of the bar */}
        <div className="h-[2px] bg-white/10 w-full">
          <div
            className="h-full w-full origin-left bg-white rounded-full transition-transform duration-500"
            style={{ transform: `scaleX(${progress / 100})` }}
          />
        </div>
      </div>
    </div>
  );
}
