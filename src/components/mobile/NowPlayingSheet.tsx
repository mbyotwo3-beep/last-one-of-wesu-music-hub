import {
  ChevronDown,
  Heart,
  Music2,
  Pause,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  Loader2,
  X,
  Radio,
} from "lucide-react";
import { useRef, useState, useEffect } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { usePlayer } from "@/stores/player";
import { StorageImage } from "@/components/StorageImage";
import { CoverArt } from "@/components/CoverArt";
import { GradientFader } from "@/components/GradientFader";
import { useArtworkGradient } from "@/hooks/use-artwork-gradient";
import { useTrackMeta } from "@/hooks/use-track-meta";
import { useSavedTrack } from "@/hooks/use-saved-track";
import { useIsNative } from "@/hooks/use-platform";
import { DownloadButton } from "@/components/DownloadButton";
import { getAudio } from "@/lib/audio";
import { QueueIcon } from "@/components/QueueIcon";

function formatTime(s: number): string {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${r.toString().padStart(2, "0")}`;
}

/**
 * Full-screen Now Playing sheet.
 * Slides up from the bottom with animation when nowPlayingOpen = true.
 * Supports swipe-down to dismiss.
 *
 * Feature: wesu-plus-completion
 */
export function NowPlayingSheet() {
  const open = usePlayer((s) => s.nowPlayingOpen);
  const track = usePlayer((s) => s.track);
  const playing = usePlayer((s) => s.playing);
  const progressSeconds = usePlayer((s) => s.progressSeconds);
  const togglePlay = usePlayer((s) => s.togglePlay);
  const skipNext = usePlayer((s) => s.skipNext);
  const skipPrev = usePlayer((s) => s.skipPrev);
  const closeNowPlaying = usePlayer((s) => s.closeNowPlaying);
  const isPreview = usePlayer((s) => s.isPreview);

  const isNative = useIsNative();
  const { data: meta } = useTrackMeta(track?.id);
  const artistId: string | undefined = meta?.artists?.id ?? meta?.artist_id;
  const albumId: string | undefined = meta?.albums?.id ?? meta?.album_id;
  const price: number = Number(meta?.price ?? 0);
  const { isSaved: liked, toggle: toggleLike } = useSavedTrack(track?.id);

  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const queue = usePlayer((s) => s.queue);
  const queueIndex = usePlayer((s) => s.queueIndex);
  const toggleShuffle = usePlayer((s) => s.toggleShuffle);
  const cycleRepeat = usePlayer((s) => s.cycleRepeat);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const setVolume = usePlayer((s) => s.setVolume);
  const seekTo = usePlayer((s) => s.seekTo);
  const [isDragging, setIsDragging] = useState(false);
  const [dragProgress, setDragProgress] = useState(0);
  const [showQueue, setShowQueue] = useState(false);

  // The ambient colour MUST be claimed before the `!track` guard below:
  // hooks cannot move behind an early return, and this sheet unmounts its
  // content when nothing is playing but stays mounted itself.
  const { css: ambientCss } = useArtworkGradient("album-art", track?.coverUrl, { sample: true });

  const touchStartY = useRef(0);
  const touchCurrentY = useRef(0);
  /** Gesture began inside a scroller/seek control — don't drive the sheet. */
  const touchIgnored = useRef(false);
  const sheetRef = useRef<HTMLDivElement>(null);

  const dur = isPreview ? 15 : (track?.durationSeconds ?? 0);
  const displayProgress = isDragging ? dragProgress : progressSeconds;
  const progressPct = dur > 0 ? Math.min((displayProgress / dur) * 100, 100) : 0;

  const loadingTrackId = usePlayer((s) => s.loadingTrackId);
  const isLoading = playing && (loadingTrackId != null || track?.audioUrl === undefined);

  // Sync volume to audio element (muted wins — a parallel effect that
  // ignored muted let sound leak while the sheet was mounted).
  useEffect(() => {
    const audio = getAudio();
    if (audio) audio.volume = muted ? 0 : volume;
  }, [volume, muted]);

  // --- Android back closes the sheet, not the route underneath -----------
  // The native shell's back handler is WebView goBack-or-background
  // (MainActivity.handleBack) and there is no JS backButton listener it
  // would ever reach. The sheet was pure store state with no history
  // entry, so back navigated the page under the open sheet — or
  // backgrounded the app at the root — instead of closing the player,
  // the one thing every music app's back does here. Opening now pushes a
  // same-URL history entry (router state spread through, so TanStack's
  // index/key survive and the pop reads as delta 0); native goBack pops
  // it and popstate closes the sheet. Closing from the UI pops the entry
  // again so it never becomes a dead back press. Link closes suppress
  // that pop: the router is already pushing the destination.
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const pushedEntryRef = useRef(false);
  const suppressPopRef = useRef(false);
  const openedPathRef = useRef<string | null>(null);
  const closeForNavigation = () => {
    suppressPopRef.current = true;
    closeNowPlaying();
  };

  // Queue view is a mode of the open sheet, not a place: reopening the
  // player used to land back on the queue list.
  useEffect(() => {
    if (!open) setShowQueue(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    openedPathRef.current = window.location.pathname;
    try {
      window.history.pushState(
        { ...window.history.state, wesuNowPlaying: true },
        "",
        window.location.href,
      );
      pushedEntryRef.current = true;
    } catch {
      /* history unavailable: back keeps its old route behaviour */
    }
    const onPop = () => {
      pushedEntryRef.current = false;
      closeNowPlaying();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [open, closeNowPlaying]);

  useEffect(() => {
    if (open || !pushedEntryRef.current) return;
    pushedEntryRef.current = false;
    if (suppressPopRef.current) {
      suppressPopRef.current = false;
      return;
    }
    try {
      if (window.history.state?.wesuNowPlaying) window.history.back();
    } catch {
      /* a stranded same-URL entry is one harmless extra back press */
    }
  }, [open]);

  // Navigating from inside the sheet without a Link onClick we own
  // (DownloadButton -> checkout/auth, like -> sign-in) left the sheet
  // covering the destination route. Any route change closes it; the
  // marker entry stays under the destination (one extra back press
  // later) rather than stealing the navigation with a history.back().
  useEffect(() => {
    if (open && openedPathRef.current && pathname !== openedPathRef.current) {
      suppressPopRef.current = true;
      closeNowPlaying();
    }
  }, [pathname, open, closeNowPlaying]);

  function handleSeekClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!dur) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    // Route through the store so preview clamping + empty-src guards apply.
    seekTo(pct * dur);
  }

  function handleSeekTouchStart() {
    setIsDragging(true);
    setDragProgress(progressSeconds);
  }

  function handleSeekTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    if (!dur || !isDragging) return;
    const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.touches[0].clientX - rect.left) / rect.width));
    setDragProgress(Math.floor(pct * dur));
  }

  function handleSeekTouchEnd() {
    if (!isDragging) return;
    setIsDragging(false);
    seekTo(dragProgress);
  }

  // Swipe down to dismiss — but only from the header. These handlers sit on the
  // sheet root, which contains the queue list and the seek bar: a downward
  // flick inside the queue dragged the whole sheet down and a scrub with slight
  // drift dismissed it. Track whether the gesture started inside a scroller.
  function inScrollable(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || typeof el.closest !== "function") return false;
    if (el.closest("[data-sheet-swipe-ignore]")) return true;
    // Any ancestor that can scroll vertically owns the gesture.
    let node: HTMLElement | null = el;
    while (node && node !== sheetRef.current) {
      if (node.scrollHeight > node.clientHeight + 1) return true;
      node = node.parentElement;
    }
    return false;
  }

  function onTouchStart(e: React.TouchEvent) {
    if (inScrollable(e.target)) {
      touchIgnored.current = true;
      touchStartY.current = 0;
      touchCurrentY.current = 0;
      return;
    }
    touchIgnored.current = false;
    touchStartY.current = e.touches[0].clientY;
    touchCurrentY.current = e.touches[0].clientY;
  }

  function onTouchMove(e: React.TouchEvent) {
    if (touchIgnored.current) return;
    touchCurrentY.current = e.touches[0].clientY;
    const delta = touchCurrentY.current - touchStartY.current;
    if (delta > 0 && sheetRef.current) {
      sheetRef.current.style.transform = `translateY(${delta}px)`;
    }
  }

  function onTouchEnd() {
    const delta = touchCurrentY.current - touchStartY.current;
    if (sheetRef.current) {
      sheetRef.current.style.transform = "";
    }
    if (delta > 80) {
      closeNowPlaying();
    }
    touchIgnored.current = false;
    touchStartY.current = 0;
    touchCurrentY.current = 0;
  }

  if (!track) return null;

  const repeatLabel =
    repeat === "off" ? "Repeat off" : repeat === "one" ? "Repeat one" : "Repeat all";

  return (
    <>
      {/* Backdrop */}
      <div
        className={`fixed inset-0 z-[80] bg-black/60 transition-opacity duration-300 ${open ? "opacity-100" : "opacity-0 pointer-events-none"}`}
        onClick={closeNowPlaying}
        aria-hidden="true"
      />

      {/* Sheet */}
      <div
        ref={sheetRef}
        className={`fixed inset-x-0 bottom-0 z-[90] flex flex-col transition-transform duration-300 ease-out ${open ? "translate-y-0" : "translate-y-full"}`}
        style={{
          // Near-black base. The colour that used to live here was one
          // hardcoded blue gradient for every song; the ambient layer below
          // now derives it from the artwork, cross-fading when the song
          // changes (GradientFader — CSS cannot transition gradients).
          background: "#07070b",
          borderRadius: "24px 24px 0 0",
          // The blurred ambient layer is larger than the sheet; without
          // clipping it bleeds past the rounded corners onto the backdrop.
          overflow: "hidden",
          isolation: "isolate",
          // 100vh (not dvh): pre-2022 WebViews drop unknown units, which
          // would leave the sheet unclamped and overflowing the screen.
          maxHeight: "100vh",
          paddingTop: "var(--safe-area-inset-top,env(safe-area-inset-top))",
          paddingBottom: "var(--safe-area-inset-bottom,env(safe-area-inset-bottom))",
        }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        role="dialog"
        aria-modal="true"
        aria-label="Now Playing"
      >
        {/* Ambient colour behind everything, from the artwork itself.
         * -z-10 keeps it under the controls; isolation on the sheet keeps
         * it from sliding behind the backdrop. Scale + blur is the Spotify
         * treatment — a glow, not a picture. The scrim re-darkens toward
         * the bottom so the transport controls keep their contrast, as the
         * flat old background guaranteed by being dark already. */}
        <div className="absolute inset-0 -z-10 pointer-events-none">
          <GradientFader
            css={ambientCss}
            duration={600}
            className="opacity-60 saturate-[1.35] scale-150 blur-2xl"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(0,0,0,0.2) 0%, rgba(2,2,6,0.72) 48%, rgba(4,4,8,0.9) 100%)",
            }}
          />
        </div>

        {/* Drag handle */}
        <div className="flex justify-center pt-3 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-white/30" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-2 shrink-0">
          <button
            onClick={closeNowPlaying}
            className="size-11 flex items-center justify-center text-white/70 hover:text-white -ml-2 cursor-pointer rounded-full hover:bg-white/10 transition-colors"
            aria-label="Close"
          >
            <ChevronDown className="size-6" />
          </button>
          <p className="text-sm font-semibold text-white">{showQueue ? "Queue" : "Now Playing"}</p>
          <button
            onClick={() => {
              usePlayer.getState().exitSong();
            }}
            className="size-11 flex items-center justify-center text-white/70 hover:text-white -mr-2 cursor-pointer rounded-full hover:bg-white/10 transition-colors"
            aria-label="Exit song"
            title="Exit song"
          >
            <X className="size-6" />
          </button>
        </div>

        {isPreview && (
          <div className="mx-6 mb-2 flex items-center justify-between gap-3 rounded-lg px-3 py-2 bg-amber-500/15 border border-amber-500/30 text-xs shrink-0">
            <span className="flex items-center gap-1.5 text-amber-300 font-medium">
              <Radio className="size-3.5" /> Playing 15-second preview
            </span>
            {price > 0 && track && (
              <Link
                to="/checkout"
                search={{ item: "song", id: track.id }}
                onClick={closeForNavigation}
                className="font-semibold text-amber-200 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Buy K{price.toFixed(0)}
              </Link>
            )}
          </div>
        )}

        {/* Album Art — large, with drop shadow. Hidden in queue mode so
            the list gets the space (the header toggle is exclusive). */}
        {!showQueue && (
          <div className="flex-1 flex items-center justify-center px-8 py-4 min-h-0">
            <div
              className="w-full max-w-xs aspect-square rounded-2xl overflow-hidden bg-[#2c2c2e]"
              style={{
                boxShadow: "0 32px 80px rgba(0,0,0,0.8), 0 8px 24px rgba(0,0,0,0.5)",
                transform: playing ? "scale(1.04)" : "scale(0.94)",
                transition: "transform 0.4s cubic-bezier(0.34,1.56,0.64,1)",
              }}
            >
              {track.coverUrl ? (
                <CoverArt
                  bucket="album-art"
                  path={track.coverUrl}
                  alt={track.title}
                  className="w-full h-full"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <Music2 className="size-24 text-white/20" />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Track info + Like */}
        <div className="flex items-center justify-between px-6 mb-3 shrink-0">
          <div className="flex-1 min-w-0 mr-4">
            {albumId ? (
              <Link
                to="/albums/$id"
                params={{ id: albumId }}
                onClick={closeForNavigation}
                className="text-xl font-bold text-white truncate block hover:underline cursor-pointer"
              >
                {track.title}
              </Link>
            ) : artistId ? (
              <Link
                to="/artists/$id"
                params={{ id: artistId }}
                onClick={closeForNavigation}
                className="text-xl font-bold text-white truncate block hover:underline cursor-pointer"
              >
                {track.title}
              </Link>
            ) : (
              <p className="text-xl font-bold text-white truncate">{track.title}</p>
            )}

            {artistId ? (
              <Link
                to="/artists/$id"
                params={{ id: artistId }}
                onClick={closeForNavigation}
                className="text-sm text-white/60 truncate mt-0.5 block hover:text-white hover:underline cursor-pointer"
              >
                {track.artistName}
              </Link>
            ) : (
              <p className="text-sm text-white/60 truncate mt-0.5">{track.artistName}</p>
            )}
          </div>
          {/* Anonymous taps redirect to /auth via the hook (replays after sign-in). */}
          <button
            onClick={toggleLike}
            className="w-11 h-11 flex items-center justify-center active:scale-90 transition-transform cursor-pointer rounded-full hover:bg-white/10"
            aria-label={liked ? "Unlike" : "Like"}
          >
            <Heart
              className={`size-6 transition-colors ${liked ? "fill-primary text-primary" : "text-white/40"}`}
            />
          </button>
        </div>
        {/* Download / Buy: the button itself resolves bought→download,
            unbought→checkout, anonymous→sign-in — always visible so the
            flow is one tap, like Spotify. */}
        {track && (
          <div className="px-6 mb-4">
            <DownloadButton
              songId={track.id}
              label="Download"
              title={track.title}
              artistName={track.artistName}
              coverUrl={track.coverUrl}
            />
          </div>
        )}

        {/* Seek bar */}
        <div className="px-6 mb-1 shrink-0" data-sheet-swipe-ignore>
          <div
            className="relative h-10 flex items-center cursor-pointer group touch-none"
            onClick={handleSeekClick}
            onTouchStart={handleSeekTouchStart}
            onTouchMove={handleSeekTouchMove}
            onTouchEnd={handleSeekTouchEnd}
            role="slider"
            tabIndex={0}
            aria-valuemin={0}
            aria-valuemax={dur}
            aria-valuenow={displayProgress}
            aria-label="Seek"
            onKeyDown={(e) => {
              // Keyboard seek: the slider was focusable-looking but had no
              // tabIndex and no key handler, so it could not be moved at all.
              if (e.key === "ArrowRight") seekTo(displayProgress + 5);
              else if (e.key === "ArrowLeft") seekTo(displayProgress - 5);
              else if (e.key === "Home") seekTo(0);
              else return;
              e.preventDefault();
            }}
          >
            <div className="w-full h-1 bg-white/20 rounded-full">
              <div
                className="h-full rounded-full bg-white relative transition-all"
                style={{ width: `${progressPct}%` }}
              >
                <div className="absolute right-0 top-1/2 -translate-y-1/2 size-3 bg-white rounded-full shadow opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>
            </div>
          </div>
          <div className="flex justify-between text-xs text-white/40 tabular-nums -mt-1">
            <span>{formatTime(displayProgress)}</span>
            <span>{dur ? formatTime(dur) : "—"}</span>
          </div>
        </div>

        {/* Playback controls */}
        <div className="flex items-center justify-between px-8 mb-4 shrink-0">
          <button
            onClick={toggleShuffle}
            className={`size-11 flex items-center justify-center transition-colors active:scale-90 cursor-pointer rounded-full hover:bg-white/10 ${shuffle ? "text-primary" : "text-white/50 hover:text-white"}`}
            aria-label={`Shuffle ${shuffle ? "on" : "off"}`}
          >
            <Shuffle className="size-5" />
          </button>

          <button
            onClick={skipPrev}
            className="w-12 h-12 flex items-center justify-center text-white hover:text-white/80 active:scale-90 transition-all cursor-pointer rounded-full hover:bg-white/10"
            aria-label="Previous"
          >
            <SkipBack className="size-7 fill-white" />
          </button>

          <button
            onClick={togglePlay}
            className="w-16 h-16 flex items-center justify-center bg-white rounded-full shadow-lg active:scale-90 transition-transform cursor-pointer hover:scale-105"
            aria-label={playing ? "Pause" : "Play"}
          >
            {isLoading ? (
              <Loader2 className="size-7 text-black animate-spin" />
            ) : playing ? (
              <Pause className="size-7 text-black fill-black" />
            ) : (
              <Play className="size-7 text-black fill-black ml-1" />
            )}
          </button>

          <button
            onClick={skipNext}
            className="w-12 h-12 flex items-center justify-center text-white hover:text-white/80 active:scale-90 transition-all cursor-pointer rounded-full hover:bg-white/10"
            aria-label="Next"
          >
            <SkipForward className="size-7 fill-white" />
          </button>

          <button
            onClick={cycleRepeat}
            className={`size-11 flex items-center justify-center transition-colors active:scale-90 cursor-pointer rounded-full hover:bg-white/10 relative ${repeat !== "off" ? "text-primary" : "text-white/50 hover:text-white"}`}
            aria-label={repeatLabel}
          >
            <Repeat className="size-5" />
            {repeat === "one" && (
              <span className="absolute bottom-0 right-0 text-[8px] font-bold text-primary">1</span>
            )}
          </button>
        </div>

        {/* Spotify-style bottom row: queue icon bottom-right, plain
            three-line glyph, no pill (CEO 27 Dec). */}
        <div className="flex items-center justify-end px-6 mb-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowQueue(!showQueue)}
            aria-label={showQueue ? "Now Playing" : "Queue"}
            aria-pressed={showQueue}
            title={showQueue ? "Now Playing" : "Queue"}
            className={`size-11 -mr-2 flex items-center justify-center rounded-full transition-all cursor-pointer active:scale-90 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${showQueue ? "text-primary" : "text-white hover:text-white/80"}`}
          >
            <QueueIcon className="size-6" />
          </button>
        </div>

        {/* Volume — hidden on native: devices use hardware buttons (and
            the slider is a no-op on iOS). */}
        {!isNative && (
          <div className="flex items-center gap-3 px-6 mb-6 shrink-0">
            <Volume2 className="size-4 text-white/40 shrink-0" />
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              className="flex-1 accent-white h-1"
              aria-label="Volume"
              style={{ accentColor: "white" }}
            />
            <Volume2 className="size-5 text-white/70 shrink-0" />
          </div>
        )}

        {/* Queue Display */}
        {showQueue && (
          <div className="flex-1 overflow-y-auto px-6 pb-6 min-h-0" data-sheet-swipe-ignore>
            <h3 className="text-lg font-semibold text-white mb-4">Queue</h3>
            {queue.length === 0 ? (
              <p className="text-sm text-white/60">Queue is empty</p>
            ) : (
              <div className="space-y-2">
                {queue.map((queueTrack, index) => (
                  <button
                    key={`${queueTrack.id}-${index}`}
                    // Always re-select: tapping the current row restarts a
                    // finished/errored track (selectionId forces reload).
                    onClick={() => {
                      usePlayer.getState().setQueue(queue, index);
                    }}
                    className={`w-full flex items-center gap-3 p-2 rounded-lg transition-colors cursor-pointer ${
                      index === queueIndex ? "bg-white/10" : "hover:bg-white/5"
                    }`}
                  >
                    <StorageImage
                      bucket="album-art"
                      path={queueTrack.coverUrl}
                      alt={queueTrack.title}
                      className="size-10 rounded overflow-hidden bg-[#2c2c2e] object-cover"
                    />
                    <div className="flex-1 min-w-0 text-left">
                      <p
                        className={`text-sm font-medium truncate ${index === queueIndex ? "text-primary" : "text-white"}`}
                      >
                        {queueTrack.title}
                      </p>
                      <p className="text-xs text-white/60 truncate">{queueTrack.artistName}</p>
                    </div>
                    {index === queueIndex && playing && (
                      <div className="flex items-center gap-0.5">
                        <div className="w-0.5 h-3 bg-primary animate-pulse" />
                        <div className="w-0.5 h-3 bg-primary animate-pulse delay-75" />
                        <div className="w-0.5 h-3 bg-primary animate-pulse delay-150" />
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
