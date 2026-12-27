import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Volume1,
  Heart,
  Loader2,
  Radio,
  X,
  Maximize2,
  Minimize2,
  Repeat,
  Repeat1,
  Shuffle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { StorageImage } from "@/components/StorageImage";
import { TrackLoading } from "@/components/TrackLoading";
import { QueueIcon } from "@/components/QueueIcon";
import { usePlayer } from "@/stores/player";
import { buildShuffleDeck } from "@/stores/play-order";
import { useAuth } from "@/hooks/use-auth";
import { useServerFn } from "@tanstack/react-start";
import {
  getSignedAudioUrl,
  getPublicAudioUrl,
  getPreviewAudioUrl,
  getDownloadAudioUrl,
  incrementPlayCount,
} from "@/lib/listener.functions";
import { recordPlay, updatePlayProgress } from "@/lib/play-history.functions";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useIsNative } from "@/hooks/use-platform";
import { computeSeekTime } from "@/lib/player-seek";
import { useTrackMeta } from "@/hooks/use-track-meta";
import { useSavedTrack } from "@/hooks/use-saved-track";
import { ShareMenu } from "@/components/ShareMenu";

import {
  preloadNative,
  playNative,
  pauseNative,
  resumeNative,
  stopNative,
  onNativeComplete,
  onNativeTimeUpdate,
  onNativePlaybackError,
  onNativeSkip,
  onNativeRemotePlayState,
  isNativeAudioAvailable,
  isNativePreloaded,
  configureNativeAudio,
  prepareNativeOfflineTrack,
  deleteNativeTempFile,
  cleanupStaleNativeTempFiles,
  seekNative,
  setNativeVolume,
  getNativeDuration,
  getNativeCurrentTime,
  isNativePlaying,
  setNativeSeekHook,
  shouldSyncPlaying,
  getLastNativeTimeUpdateAt,
  getLastNativeCommandAt,
  markNativeCommand,
  buildNotificationMetadata,
  setPlaybackServiceActive,
  shouldRunPlaybackService,
  shouldAdoptNullAsPaused,
  ensurePlaybackNotificationPermission,
} from "@/lib/native-audio";
import { resolveImageUrl } from "@/lib/storage-url";
import {
  isTrackDownloaded,
  getOfflineObjectUrl,
  isVaultLicenseStale,
  VAULT_LICENSE_MAX_AGE_MS,
  decideStaleVaultPlayback,
} from "@/lib/offline-vault";
import { supabase } from "@/integrations/supabase/client";
import {
  getAudio,
  connectionHints,
  isMeteredSlowConnection,
  preloadModeFor,
  primeAudio,
  getCachedAudioUrl,
  setCachedAudioUrl,
  evictCachedAudioUrlForUser,
  previewCapDecision,
  audioUrlTtlMs,
} from "@/lib/audio";
import { registerMediaUrl, prefetchNextTrackBytes } from "@/lib/media-cache";
import { stallDecision } from "@/lib/playback-stall";

let _nativeAvailable: boolean | null = null;

/** Offline dead-end message — always paired with a way into downloads. */
export const OFFLINE_PLAY_MESSAGE = "You're offline — your downloaded songs still play.";

function fmt(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function PlayerBar({ audioOnly = false }: { audioOnly?: boolean } = {}) {
  const track = usePlayer((s) => s.track);
  const playing = usePlayer((s) => s.playing);
  const progressSeconds = usePlayer((s) => s.progressSeconds);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const queue = usePlayer((s) => s.queue);
  const queueIndex = usePlayer((s) => s.queueIndex);
  const togglePlay = usePlayer((s) => s.togglePlay);
  const setAudioUrl = usePlayer((s) => s.setAudioUrl);
  const setProgress = usePlayer((s) => s.setProgress);
  const setVolume = usePlayer((s) => s.setVolume);
  const toggleMute = usePlayer((s) => s.toggleMute);
  const toggleShuffle = usePlayer((s) => s.toggleShuffle);
  const cycleRepeat = usePlayer((s) => s.cycleRepeat);
  const skipNext = usePlayer((s) => s.skipNext);
  const skipPrev = usePlayer((s) => s.skipPrev);

  const { user } = useAuth();
  const isNative = useIsNative();
  // Live platform flag: the hook reports "web" on first render and flips
  // after mount. Async load flows must read the ref (never a stale closure)
  // or cold-started tracks resolve through the wrong engine permanently.
  const isNativeRef = useRef(isNative);
  isNativeRef.current = isNative;
  // Previous render's flag — detects the web→native flip to re-resolve.
  const prevIsNativeRef = useRef(isNative);
  const getSignedFn = useServerFn(getSignedAudioUrl);
  const getPublicFn = useServerFn(getPublicAudioUrl);
  const getPreviewFn = useServerFn(getPreviewAudioUrl);
  const probeDownloadFn = useServerFn(getDownloadAudioUrl);
  const incrementFn = useServerFn(incrementPlayCount);
  const recordPlayFn = useServerFn(recordPlay);
  const updatePlayProgressFn = useServerFn(updatePlayProgress);

  const [loading, setLoading] = useState(false);
  const wasLoadingRef = useRef(false);
  useEffect(() => {
    const st = usePlayer.getState();
    if (loading && st.track) st.setLoadingTrack(st.track.id);
    else if (!loading && wasLoadingRef.current) st.setLoadingTrack(null);
    wasLoadingRef.current = loading;
  }, [loading]);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  /** Offline dead-end with a way out: tapping it opens the downloads list. */
  const showOfflineNotice = () => {
    setError(OFFLINE_PLAY_MESSAGE);
    toast.error("You're offline", {
      description: "Your downloaded songs still play.",
      action: {
        label: "My downloads",
        onClick: () => navigate({ to: "/downloads" }),
      },
      duration: 6000,
    });
  };
  const [isExpanded, setIsExpanded] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const isPreview = usePlayer((s) => s.isPreview);
  const setIsPreview = usePlayer((s) => s.setIsPreview);
  const [audioDuration, setAudioDuration] = useState<number>(0);
  const selectionId = usePlayer((s) => s.selectionId);
  // Manual retry counter: pressing play on a failed track re-runs resolution
  // instead of sitting on a dead source. Tracks the STORE's retryNonce too —
  // it was dead state before (retry() bumped it and nothing read it), so a
  // retry triggered from the store (the MiniPlayer error strip, togglePlay
  // after a failure) never re-ran resolution at all.
  const [retryNonce, setRetryNonce] = useState(0);
  const appliedRetryRef = useRef(0);
  const storeRetryNonce = usePlayer((s) => s.retryNonce);
  useEffect(() => {
    if (storeRetryNonce === 0) return;
    appliedRetryRef.current = storeRetryNonce;
    setRetryNonce((n) => n + 1);
  }, [storeRetryNonce]);
  // The selection the engine has loaded (or is loading). Keyed off the
  // store's selectionId — NOT the track id — so re-selecting the same song
  // (queue duplicates, retry after failure) always reloads.
  const currentSelectionRef = useRef<number | null>(null);
  const currentTrackIdRef = useRef<string | null>(null);
  // App-private staged file for native offline playback (deleted on change).
  const nativeTempPathRef = useRef<string | null>(null);
  // Staged cover art beside it (deleted together).
  const nativeTempArtPathRef = useRef<string | null>(null);
  /** Drop both staged temp files (app-private cache — always safe). */
  const dropNativeTempFiles = () => {
    deleteNativeTempFile(nativeTempPathRef.current).catch(() => {});
    nativeTempPathRef.current = null;
    deleteNativeTempFile(nativeTempArtPathRef.current).catch(() => {});
    nativeTempArtPathRef.current = null;
  };
  const trackedHistoryTrackRef = useRef<string | null>(null);
  const resolvedForUserRef = useRef<string | null>(null);
  const nativeCleanupRef = useRef<(() => void) | null>(null);
  const audioEventsCleanupRef = useRef<(() => void) | null>(null);
  // Separate from the audio-element listeners: the native engine error hook
  // must be torn down on every selection change, or a failure from a skipped
  // track surfaces on the one now playing.
  const nativeErrorCleanupRef = useRef<(() => void) | null>(null);
  const trackSessionDetachRef = useRef<(() => void) | null>(null);
  // In-flight native stop from the track-change branch, awaited at the top
  // of loadUrl so a reselect can't unload the asset being preloaded.
  const pendingStopRef = useRef<Promise<void> | null>(null);
  // Selections that already burned their one auto-retry after a native
  // start failure (e.g. notification-STOP unloaded the asset).
  const nativeRetryRef = useRef<number | null>(null);
  // Mid-track recovery (user-reported "song stops by itself"): where the
  // native engine died, so the one-shot error retry below can rewind the
  // reloaded asset there instead of restarting the song from 0.
  const resumeAtRef = useRef<{ trackId: string; seconds: number } | null>(null);
  // Auto-recoveries used by the CURRENT track. Reset whenever a different
  // track loads; bounds the reload loop if a source is persistently dead
  // (every error retry that "starts" clears nativeRetryRef via the success
  // path, so the counter — not the ref — is what stops the ping-pong).
  const nativeRecoveriesRef = useRef(0);
  // Native pre-warm of the upcoming track. Consumed (not re-preloaded)
  // when the selection advances to it; unloaded when the selection moves
  // elsewhere. The warmed URL travels along: entitlements can change between
  // warm and advance (preview→full after purchase), and a stale URL must
  // reload, never replay.
  const warmedAssetRef = useRef<{ id: string; url: string } | null>(null);
  const watchdogRecoveringRef = useRef(false);
  // Consecutive "unknown" polls for the current selection (plugin emits no
  // event on notification-STOP/dismiss — the asset just vanishes).
  const nativeNullStreakRef = useRef<{ sel: number | null; n: number }>({ sel: null, n: 0 });
  // Reconciler start-window: timestamp the selection started loading + the
  // selection native last reported playing for. Slow networks can buffer
  // several seconds after resolve — "paused" must not be adopted until
  // we've either seen playing or the start window elapsed.
  const loadStartedAtRef = useRef(0);
  const nativeSeenPlayingRef = useRef<number | null>(null);

  /**
   * The UI believes audio is playing but the native engine refused to
   * start (returns false instead of throwing). Re-resolve once per
   * selection for a fresh preload; if that also fails, park as paused
   * with a retry message instead of showing playing-while-silent.
   */
  function noteNativeStartFailure() {
    const sel = currentSelectionRef.current;
    if (nativeRetryRef.current === sel) {
      nativeRetryRef.current = null;
      usePlayer.setState({ playing: false });
      setError("Playback was interrupted. Tap play to try again.");
    } else {
      nativeRetryRef.current = sel;
      setRetryNonce((n) => n + 1);
    }
  }
  // Latest known media duration for the lock-screen position state
  // (HTML element on web, native getDuration on device). Seeded from the
  // track row: the plugin's getDuration always resolves 0 (it posts to the
  // UI thread and returns before the value lands), so without this the
  // lock-screen progress stays frozen on native.
  const durationRef = useRef<number>(0);
  const previewTimerRef = useRef<NodeJS.Timeout | null>(null);
  const { data: meta } = useTrackMeta(track?.id);
  // The track-meta query resolves AFTER the load effect has already run (its
  // deps don't include `meta`), so reading `meta` there showed the PREVIOUS
  // track's album title on the lock screen and the previous track's price in
  // the "Buy this track" banner. Gate them on the id the data belongs to: while
  // it doesn't match, the caller shows nothing rather than the wrong value.
  const metaTrackId = (meta as { id?: string } | undefined)?.id;
  const metaForTrack = !!track && metaTrackId === track.id;
  const albumTitle: string | undefined = metaForTrack
    ? ((meta?.albums?.title ?? meta?.album_title) as string | undefined)
    : undefined;
  const artistId: string | undefined = meta?.artists?.id ?? meta?.artist_id;
  const albumId: string | undefined = meta?.albums?.id ?? meta?.album_id;
  // Same id gate as albumTitle — the "Buy this track" banner must not quote the
  // previous track's price for the frame or two before the query lands.
  const trackPrice: number = metaForTrack ? Number(meta?.price ?? 0) : 0;
  const { isSaved: liked, toggle: toggleLike } = useSavedTrack(track?.id);

  // One-time native hygiene: drop staged temp files orphaned by an app
  // kill. The engine re-stages on demand, so this is always safe.
  useEffect(() => {
    if (!isNative) return;
    cleanupStaleNativeTempFiles().catch(() => {});
  }, [isNative]);

  // Next-track URL prefetch: resolve the upcoming track's signed URL ~1.5s
  // after the current one starts, so skips start instantly (Spotify-like).
  // Only warms the signed-URL cache — no audio is preloaded, entitlements
  // don't change, preview URLs live minutes, and anything stale re-resolves.
  // Natively the warmed URL is ALSO preloaded into ExoPlayer (see
  // warmNextTrack): advancing later is then a single play() instead of a
  // resolve→preload→play chain, which stalls when backgrounded WebViews
  // throttle JS. At most one warmed asset; vault copies skip warming.
  async function warmNextTrack(
    target: { id: string; title: string; artistName: string; coverUrl?: string | null },
    url: string,
    forSelection: number,
  ): Promise<void> {
    try {
      if (!isNativeRef.current || !_nativeAvailable) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      // Data Saver / 2G: preloading the whole next track into ExoPlayer
      // spends the listener's data on a song they may never reach. The
      // signed URL is still warmed by the caller, so a skip stays fast.
      if (isMeteredSlowConnection(connectionHints())) return;
      if (currentSelectionRef.current !== forSelection) return;
      if (warmedAssetRef.current?.id === target.id) return;
      if (await isTrackDownloaded(target.id).catch(() => false)) return;
      let artworkUrl: string | undefined;
      try {
        const resolved = await resolveImageUrl("album-art", target.coverUrl);
        if (resolved) artworkUrl = resolved;
      } catch {
        /* decorative */
      }
      if (currentSelectionRef.current !== forSelection) return;
      const ok = await preloadNative(
        target.id,
        url,
        true,
        buildNotificationMetadata({
          title: target.title,
          artistName: target.artistName,
          artworkUrl: artworkUrl ?? null,
        }),
      );
      if (!ok) return;
      if (currentSelectionRef.current !== forSelection) {
        // Warmed for a dead selection — drop it, never leak an asset.
        await stopNative(target.id).catch(() => {});
        return;
      }
      const prev = warmedAssetRef.current;
      warmedAssetRef.current = { id: target.id, url };
      if (prev && prev.id !== target.id) {
        await stopNative(prev.id).catch(() => {});
      }
    } catch {
      /* best effort only — advances just resolve normally */
    }
  }
  useEffect(() => {
    if (!track || !playing) return;
    const sel = selectionId;
    const myIndex = queueIndex;
    const timer = setTimeout(() => {
      (async () => {
        try {
          if (currentSelectionRef.current !== sel) return;
          const st = usePlayer.getState();
          const q = st.queue;
          if (q.length < 2) return;
          // Warm the track that will ACTUALLY play next. This always assumed
          // in-order, so with shuffle on it pre-fetched a track the shuffle
          // would never choose — leaving the audible skip to stall on a cold
          // resolve. Same helper the store uses, so they can never disagree.
          let next: number;
          if (st.shuffle) {
            const deck = st.shuffleDeck ?? buildShuffleDeck(q.length, st.queueIndex);
            next = deck.cursor < deck.order.length ? deck.order[deck.cursor] : -1;
            if (next < 0) return;
          } else {
            next = st.queueIndex + 1;
            if (next >= q.length) {
              if (st.repeat !== "all") return;
              next = 0;
            }
          }
          const target = q[next];
          if (!target || target.id === track.id) return;
          // Data Saver / 2G: no speculative prefetch at all — not even the
          // URL warm. The advance resolves on demand like it always did.
          if (isMeteredSlowConnection(connectionHints())) return;
          const uid = user?.id ?? null;
          const alreadyWarm = getCachedAudioUrl(target.id, uid);
          if (alreadyWarm) {
            // URL is warm; on a good connection also pull the bytes into
            // the media cache so the advance starts from disk. Web only —
            // the native engine does not read the service-worker cache.
            if (isNative) {
              await warmNextTrack(target, alreadyWarm.url, sel);
            } else {
              void prefetchNextTrackBytes({
                url: alreadyWarm.url,
                trackId: target.id,
                kind: alreadyWarm.previewMode ? "preview" : user ? "full" : "free",
                userId: uid,
                entitlementCheckedAt:
                  alreadyWarm.expiresAt - audioUrlTtlMs(alreadyWarm.previewMode),
              });
            }
            return;
          }
          // Vault copies play instantly anyway — nothing to warm.
          if (await isTrackDownloaded(target.id).catch(() => false)) return;
          if (currentSelectionRef.current !== sel) return;
          const { data: sess } = await supabase.auth
            .getSession()
            .catch(() => ({ data: null as any }));
          const accessToken = (sess as any)?.session?.access_token ?? null;
          if (user) {
            let signed: { url: string; requiresPurchase?: boolean } | null = null;
            try {
              signed = await getSignedFn({ data: { song_id: target.id } });
            } catch {
              signed = null;
            }
            if (currentSelectionRef.current !== sel) return;
            if (signed && signed.url && !signed.requiresPurchase) {
              setCachedAudioUrl(target.id, user.id, signed.url, false);
            } else {
            const res = await getPreviewFn({
              data: { song_id: target.id, access_token: accessToken },
            });
            if (currentSelectionRef.current !== sel) return;
            if (res?.url) setCachedAudioUrl(target.id, user.id, res.url, true);
            }
          } else {
            let publicRes: { url: string } | null = null;
            try {
              publicRes = await getPublicFn({ data: { song_id: target.id } });
            } catch {
              publicRes = null;
            }
            if (currentSelectionRef.current !== sel) return;
            if (publicRes && publicRes.url) {
              setCachedAudioUrl(target.id, null, publicRes.url, false);
            } else {
            const res = await getPreviewFn({
              data: { song_id: target.id, access_token: accessToken },
            });
            if (currentSelectionRef.current !== sel) return;
            if (res?.url) setCachedAudioUrl(target.id, null, res.url, true);
            }
          }
          // Engine pre-warm for the advance (single play() later instead of
          // a full resolve chain under throttled background JS).
          if (currentSelectionRef.current !== sel) return;
          const warmed = getCachedAudioUrl(target.id, user?.id ?? null);
          if (warmed?.url) {
            await warmNextTrack(target, warmed.url, sel);
            // Good-connection byte prefetch into the media cache (the
            // policy inside refuses Data Saver / 2G / 3G / unknown).
            if (!isNative && currentSelectionRef.current === sel) {
              void prefetchNextTrackBytes({
                url: warmed.url,
                trackId: target.id,
                kind: warmed.previewMode ? "preview" : user ? "full" : "free",
                userId: user?.id ?? null,
              });
            }
          }
        } catch {
          /* best effort only — skips just resolve normally */
        }
      })();
    }, 1500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id, selectionId, playing, queueIndex, repeat, shuffle, user?.id, isNative]);

  // Load audio when the selection changes (or auth identity changes, or
  // the user manually retries a failed load).
  useEffect(() => {
    // Platform flip first (before the !track return): the hook reports
    // "web" on first render, so a cold-started (persisted) track initially
    // resolves through the HTML engine on native — re-resolve below.
    const flippedToNative = prevIsNativeRef.current === false && isNative === true;
    prevIsNativeRef.current = isNative;
    if (!track) {
      const previousId = currentTrackIdRef.current;
      const previousProgress = usePlayer.getState().progressSeconds;
      if (user && previousId && !isPreview && previousProgress > 0) {
        updatePlayProgressFn({
          data: { song_id: previousId, progress_seconds: previousProgress },
        }).catch(() => {});
      }
      if (currentTrackIdRef.current) stopNative(currentTrackIdRef.current).catch(() => {});
      if (warmedAssetRef.current) {
        stopNative(warmedAssetRef.current.id).catch(() => {});
        warmedAssetRef.current = null;
      }
      nativeCleanupRef.current?.();
      nativeCleanupRef.current = null;
      audioEventsCleanupRef.current?.();
      audioEventsCleanupRef.current = null;
      nativeErrorCleanupRef.current?.();
      nativeErrorCleanupRef.current = null;
      dropNativeTempFiles();
      getAudio().pause();
      // Clear stale lock-screen / notification controls on exit.
      try {
        if (typeof window !== "undefined" && "mediaSession" in navigator) {
          navigator.mediaSession.metadata = null;
        }
      } catch {
        /* ignore — unsupported browsers */
      }
      currentTrackIdRef.current = null;
      currentSelectionRef.current = null;
      setLoading(false);
      setIsPreview(false);
      setAudioDuration(0);
      trackedHistoryTrackRef.current = null;
      if (previewTimerRef.current) {
        clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
      return;
    }
    const isSameSelection =
      currentSelectionRef.current === selectionId && appliedRetryRef.current === retryNonce;
    if (isSameSelection) {
      // Same selection, but auth identity changed (login/logout/purchase)
      // while in preview mode → re-resolve entitlement instead of staying
      // stuck. Cold-start platform flip with an already-resolved track →
      // re-resolve through the (now native) engine so notifications and
      // background playback exist. Otherwise nothing new to load.
      if (resolvedForUserRef.current !== (user?.id ?? null) && usePlayer.getState().isPreview) {
        // fall through to re-resolve
      } else if (!(
        flippedToNative &&
        currentTrackIdRef.current &&
        track.audioUrl !== undefined &&
        track.audioUrl !== null
      )) {
        return;
      }
    }

    if (currentTrackIdRef.current) {
      const previousId = currentTrackIdRef.current;
      const previousProgress = usePlayer.getState().progressSeconds;
      if (user && !isPreview && previousProgress > 0) {
        updatePlayProgressFn({
          data: { song_id: previousId, progress_seconds: previousProgress },
        }).catch(() => {});
      }
      // Stop the old asset first: same-id reselect (queue duplicate /
      // retry) would otherwise unload the asset the new load below is
      // about to preload. Awaited at the top of loadUrl (this body is sync).
      pendingStopRef.current = stopNative(previousId).catch(() => {});
      nativeCleanupRef.current?.();
      nativeCleanupRef.current = null;
      audioEventsCleanupRef.current?.();
      audioEventsCleanupRef.current = null;
      nativeErrorCleanupRef.current?.();
      nativeErrorCleanupRef.current = null;
      // Drop the previous track's staged offline files (app-private cache).
      dropNativeTempFiles();
      // Drop a pre-warmed next asset that never got played (selection moved
      // elsewhere). A warm for the NEW track is consumed below instead.
      if (warmedAssetRef.current && warmedAssetRef.current.id !== track.id) {
        stopNative(warmedAssetRef.current.id).catch(() => {});
        warmedAssetRef.current = null;
      }
    }

    currentSelectionRef.current = selectionId;
    appliedRetryRef.current = retryNonce;
    // Recovery state belongs to the track that errored: loading any OTHER
    // track drops the rewind position and refills the recovery budget, or
    // a later re-select of that track would seek to a minutes-old position
    // on a fresh play. A retry re-run of the SAME track keeps both.
    if (currentTrackIdRef.current !== track.id) {
      resumeAtRef.current = null;
      nativeRecoveriesRef.current = 0;
    }
    currentTrackIdRef.current = track.id;
    // Seed lock-screen duration from the row immediately (see ref note).
    durationRef.current = track.durationSeconds ?? 0;
    resolvedForUserRef.current = user?.id ?? null;
    trackedHistoryTrackRef.current = null;
    setError(null);
    setLoading(true);
    loadStartedAtRef.current = Date.now();
    // Stamp the command clock: the reconciler must not mistake slow
    // buffering for a lock-screen pause while this selection loads.
    markNativeCommand();
    // Mobile controls use the shared track URL to distinguish in-flight
    // resolution from a ready or failed audio source.
    setAudioUrl(undefined);
    setIsPreview(false);
    setAudioDuration(0);
    if (previewTimerRef.current) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }

    const audio = getAudio();
    // Kill the previous song IMMEDIATELY: pause() alone leaves the old src
    // attached, and the play-state sync effect would resume the OLD song
    // while the new URL resolves ("plays previous song first" bug). It also
    // drops any primed silent placeholder so a failed load can never leave
    // the element "playing" silence.
    audio.pause();
    try {
      audio.removeAttribute("src");
      audio.load();
    } catch {
      /* ignore — element already empty */
    }

    let retries = 0;
    const isCurrentTrack = () =>
      currentSelectionRef.current === selectionId && appliedRetryRef.current === retryNonce;
    async function loadUrl() {
      try {
        // Let the previous asset's stop/unload land before preloading —
        // otherwise a same-id reselect kills the new playback.
        await pendingStopRef.current;
        pendingStopRef.current = null;
        let url = "";
        let previewMode = false;
        // Encrypted on-device copy wins over streaming (instant, works
        // offline). Vault tracks only ever land there after a server-side
        // entitlement check, so this is always full-length audio.
        let offline = false;
        try {
          if (await isTrackDownloaded(track!.id)) {
            const obj = await getOfflineObjectUrl(track!.id);
            if (obj && isCurrentTrack()) {
              // Spotify-style license check: copies older than 30 days
              // revalidate purchase when online. Offline (or a probe that
              // fails for non-purchase reasons) always plays — offline
              // must work offline.
              const stale = await isVaultLicenseStale(track!.id, VAULT_LICENSE_MAX_AGE_MS);
              const online = typeof navigator === "undefined" || navigator.onLine !== false;
              let purchaseFailed = false;
              if (stale && online && user) {
                try {
                  await probeDownloadFn({ data: { song_id: track!.id } });
                } catch (e) {
                  const msg = e instanceof Error ? e.message : "";
                  purchaseFailed = /purchase|buy|entitl|unlock|payment|402|403/i.test(msg);
                }
                if (!isCurrentTrack()) return;
              }
              if (
                decideStaleVaultPlayback({ stale, online, probePurchaseFailed: purchaseFailed }) ===
                "blocked"
              ) {
                setLoading(false);
                setAudioUrl(null);
                setError("This download needs re-verifying — buy this track to keep it offline.");
                if (usePlayer.getState().playing) usePlayer.getState().togglePlay();
                return;
              }
              url = obj;
              offline = true;
            }
          }
        } catch {
          offline = false; // corrupt vault copy → fall through to streaming
        }

        if (offline) {
          // Resolved from the vault — nothing more to fetch.
        } else if (typeof navigator !== "undefined" && navigator.onLine === false) {
          // Fail fast while offline: retries would just burn 2s re-hitting
          // an unreachable network before showing the same message.
          setLoading(false);
          setAudioUrl(null);
          showOfflineNotice();
          if (usePlayer.getState().playing) usePlayer.getState().togglePlay();
          return;
        }

        const cached = !offline && getCachedAudioUrl(track!.id, user?.id ?? null);
        if (cached) {
          url = cached.url;
          previewMode = cached.previewMode;
        } else if (!offline) {
          // Get current access token for entitlement-checked preview of paid tracks.
          const { data: sess } = await supabase.auth.getSession();
          const accessToken = sess.session?.access_token ?? null;

          if (user) {
            let signed: { url: string; requiresPurchase?: boolean } | null = null;
            try {
              signed = await getSignedFn({ data: { song_id: track!.id } });
            } catch {
              signed = null;
            }
            if (signed && signed.url && !signed.requiresPurchase) {
              url = signed.url;
            } else {
              const res = await getPreviewFn({
                data: { song_id: track!.id, access_token: accessToken },
              });
              url = res.url;
              previewMode = true;
            }
          } else {
            // Check if it's a free track first so anonymous listeners hear the full song
            let publicRes: { url: string } | null = null;
            try {
              publicRes = await getPublicFn({ data: { song_id: track!.id } });
            } catch {
              publicRes = null;
            }
            if (publicRes && publicRes.url) {
              url = publicRes.url;
              previewMode = false;
            } else {
              const res = await getPreviewFn({
                data: { song_id: track!.id, access_token: accessToken },
              });
              url = res.url;
              previewMode = true;
            }
          }

          if (!offline && url && /^https?:\/\//i.test(url)) {
            setCachedAudioUrl(track!.id, user?.id ?? null, url, previewMode);
          }
        }

        // A newer selection may have replaced this request while it was
        // resolving. Never publish or play an old track's URL on the new one.
        if (!isCurrentTrack()) return;

        // Validate URL. Offline copies are same-tab Blob URLs (never touch
        // the network); remote URLs must be absolute HTTPS/HTTP so the
        // browser can't resolve a bare filename against the current origin
        // (which caused the OpaqueResponseBlocking errors on wesuplus.com).
        const isUsableUrl = !!url && (offline || /^https?:\/\//i.test(url) || /^blob:/i.test(url));
        if (!isUsableUrl) {
          throw new Error("Audio unavailable (invalid URL)");
        }

        // Tell the service worker what the server authorised for this URL,
        // BEFORE the element requests it: preview → capped head retained;
        // bought song → retained whole under user+track; free → whole.
        // Vault (offline) URLs are blob: and never registered.
        if (!offline) {
          registerMediaUrl({
            url,
            trackId: track!.id,
            kind: previewMode ? "preview" : user ? "full" : "free",
            userId: user?.id ?? null,
            entitlementCheckedAt: cached
              ? cached.expiresAt - audioUrlTtlMs(cached.previewMode)
              : Date.now(),
          });
        }

        setIsPreview(previewMode);

        if (isNativeRef.current) {
          if (_nativeAvailable === null) {
            _nativeAvailable = await isNativeAudioAvailable();
          }
          if (_nativeAvailable) {
            // Music-app behavior: background playback + notification /
            // lock-screen controls. Without this the plugin plays in the
            // foreground only, with no system controls.
            await configureNativeAudio().catch(() => {});
            if (!isCurrentTrack()) return;
            // Native plugin cannot play Blob URLs: stage the decrypted
            // vault bytes as an app-private temp file instead.
            let assetUrl = url;
            // file:// (and content://) URIs count as URLs per plugin docs.
            const assetIsUrl = true;
            let nativeViable = true;
            let stagedCoverUri: string | null = null;
            if (offline) {
              const staged = await prepareNativeOfflineTrack(track!.id);
              if (!isCurrentTrack()) {
                // Superseded while staging: drop the orphan instead of
                // leaking it in the cache dir.
                if (staged) {
                  await deleteNativeTempFile(staged.path);
                  await deleteNativeTempFile(staged.coverPath ?? null);
                }
                return;
              }
              if (staged) {
                // Same-song reselect stages the identical paths — never
                // delete the files we just wrote.
                if (nativeTempPathRef.current !== staged.path) {
                  await deleteNativeTempFile(nativeTempPathRef.current);
                }
                nativeTempPathRef.current = staged.path;
                nativeTempArtPathRef.current = staged.coverPath ?? null;
                assetUrl = staged.uri;
                stagedCoverUri = staged.coverUri ?? null;
              } else {
                // Staging unavailable (no Filesystem plugin / corrupt
                // vault) — fall through to the HTML path below, which
                // plays the Blob URL fine.
                nativeViable = false;
              }
            }
            if (!nativeViable) {
              // Skip the native block without touching availability flags.
            } else {
              // Resolve cover art to a renderable URL for the notification /
              // lock screen. Offline: prefer the vault-staged file (zero
              // network — the remote URL can't load without signal). Raw DB
              // storage paths are not playable artwork — covers are
              // decorative, so failures never break playback.
              let artworkUrl: string | undefined;
              if (offline && stagedCoverUri) {
                artworkUrl = stagedCoverUri;
              } else {
                try {
                  const resolved = await resolveImageUrl("album-art", track!.coverUrl);
                  if (resolved) artworkUrl = resolved;
                } catch {
                  /* ignore */
                }
              }
              if (!isCurrentTrack()) return;
              // Already id-gated above: never show the previous track's album.
              const albumTitle = metaForTrack
                ? ((meta as any)?.albums?.title ?? (meta as any)?.album_title)
                : undefined;
              // Pre-warmed by the prefetch below: never preload twice (the
              // plugin rejects duplicate asset ids, which used to knock the
              // engine onto the fallback path and kill follow-on previews).
              // Consume only when the warmed URL is still the resolved one —
              // entitlements can flip preview→full between warm and advance.
              // A loaded-but-stale asset (expired URL, failed retry) unloads
              // first so the fresh URL preloads cleanly.
              let preloaded: boolean;
              const warmed = warmedAssetRef.current;
              const alreadyLoaded = await isNativePreloaded(track!.id).catch(() => false);
              if (alreadyLoaded && warmed?.id === track!.id && warmed.url === assetUrl) {
                warmedAssetRef.current = null;
                preloaded = true;
              } else {
                if (alreadyLoaded) {
                  await stopNative(track!.id).catch(() => {});
                }
                preloaded = await preloadNative(
                  track!.id,
                  assetUrl,
                  assetIsUrl,
                  buildNotificationMetadata({
                    title: track!.title,
                    artistName: track!.artistName,
                    albumTitle: typeof albumTitle === "string" ? albumTitle : null,
                    artworkUrl: artworkUrl ?? null,
                  }),
                );
              }
              if (!preloaded) {
                // Transient failure (or late plugin registration): re-probe
                // next selection, play via HTML below right now.
                _nativeAvailable = null;
              }
              if (preloaded) {
                if (!isCurrentTrack()) {
                  await stopNative(track!.id).catch(() => {});
                  return;
                }
                // Native playback is ready only after preload succeeds.
                // For offline tracks the marker is the staged file URI.
                setAudioUrl(assetUrl);
                if (usePlayer.getState().playing) {
                  const started = await playNative(track!.id).catch(() => false);
                  if (!started) noteNativeStartFailure();
                  else if (nativeRetryRef.current === currentSelectionRef.current) {
                    nativeRetryRef.current = null;
                  }
                }
                setLoading(false);
                if (user && !previewMode && trackedHistoryTrackRef.current !== track!.id) {
                  trackedHistoryTrackRef.current = track!.id;
                  recordPlayFn({ data: { song_id: track!.id, progress_seconds: 0 } }).catch(
                    () => {},
                  );
                }
                if (previewMode) {
                  const previewSelection = selectionId;
                  // Give-up clock for the cap below measures STALL — time
                  // actually PLAYING without progress — never wall-clock
                  // since load. The old elapsed-since-load input killed
                  // RESUMED previews: pause a preview for 2+ minutes (a
                  // call, backgrounded, overnight), resume, and the next
                  // tick force-advanced — on a one-track queue skipNext
                  // has nowhere to go and STOPS playback. That was the
                  // users' "song stops/pauses by itself" report.
                  let lastHeard = 0;
                  let lastProgressAt = Date.now();
                  const tickPreviewCap = () => {
                    if (currentSelectionRef.current !== previewSelection) return;
                    const st = usePlayer.getState();
                    const heard = st.progressSeconds;
                    if (!st.playing) {
                      // Paused: freeze the stall clock and KEEP the timer
                      // alive — dropping it here used to strand a resumed
                      // preview with no cap ticking at all.
                      lastHeard = heard;
                      lastProgressAt = Date.now();
                      previewTimerRef.current = setTimeout(tickPreviewCap, 2000);
                      return;
                    }
                    if (heard > lastHeard) {
                      lastHeard = heard;
                      lastProgressAt = Date.now();
                    }
                    const action = previewCapDecision({
                      playing: st.playing,
                      heardSeconds: heard,
                      elapsedMs: Date.now() - lastProgressAt,
                      repeatOne: st.repeat === "one",
                    });
                    if (action === "idle") {
                      previewTimerRef.current = setTimeout(tickPreviewCap, 2000);
                      return;
                    }
                    if (action === "replay") {
                      // The engine restarts from 0: reset the heard baseline
                      // so the stall clock tracks the NEW pass, not the old.
                      lastHeard = 0;
                      lastProgressAt = Date.now();
                      seekNative(track!.id, 0).catch(() => {});
                      return;
                    }
                    if (action === "advance") {
                      st.skipNext();
                      return;
                    }
                    previewTimerRef.current = setTimeout(tickPreviewCap, 2000);
                  };
                  previewTimerRef.current = setTimeout(tickPreviewCap, 15000);
                }
                const cleanup = await onNativeComplete(track!.id, () => {
                  if (usePlayer.getState().repeat === "one") {
                    // Restart from 0 — replaying a completed asset directly
                    // is plugin-dependent.
                    seekNative(track!.id, 0).catch(() => {});
                    playNative(track!.id).catch(() => {});
                    return;
                  }
                  usePlayer.getState().skipNext();
                  if (track && user && !previewMode) {
                    updatePlayProgressFn({
                      data: {
                        song_id: track!.id,
                        progress_seconds: Math.floor(track.durationSeconds ?? 0),
                      },
                    }).catch(() => {});
                    incrementFn({ data: { song_id: track!.id } }).catch(() => {});
                  }
                });
                // Engine error (WESU PATCH in the plugin: onPlayerError was
                // never wired, so a mid-track failure used to be silent and
                // the UI stayed frozen on "playing"). Drop the cached signed
                // URL first — replaying a 403'd URL is permanent until it is
                // evicted, so without this a retry could never succeed.
                //
                // This is the user-reported "song stops by itself" bug: the
                // handler used to just surface a message and leave dead air
                // when a transient network drop killed the ExoPlayer source
                // mid-track. Now it recovers the way the web stall watchdog
                // does — one automatic reload per failure (fresh signed URL
                // → preload → play), rewound to the last reported position
                // so the song CONTINUES instead of restarting. A persistently
                // dead source gets at most two reloads, then auto-advances
                // when online; offline it parks as paused with the reconnect
                // message instead of burning data on doomed reloads.
                const errorCleanup = await onNativePlaybackError(track!.id, (code) => {
                  if (!isCurrentTrack()) return;
                  console.error("[player] native playback error", code, track!.id);
                  evictCachedAudioUrlForUser(track!.id, user?.id ?? null);
                  setLoading(false);
                  const offline =
                    typeof navigator !== "undefined" && navigator.onLine === false;
                  const sel = currentSelectionRef.current;
                  if (
                    !offline &&
                    nativeRetryRef.current !== sel &&
                    nativeRecoveriesRef.current < 2
                  ) {
                    nativeRecoveriesRef.current++;
                    nativeRetryRef.current = sel;
                    // Capture BEFORE retry() — it zeroes progressSeconds.
                    const pos = usePlayer.getState().progressSeconds;
                    if (pos > 1) resumeAtRef.current = { trackId: track!.id, seconds: pos };
                    usePlayer.getState().retry();
                    return;
                  }
                  nativeRetryRef.current = null;
                  if (!offline) {
                    // Retry budget burned and the source is still dying:
                    // advance the queue rather than strand it on dead air.
                    usePlayer.getState().skipNext();
                    return;
                  }
                  usePlayer.setState({ playing: false });
                  const message = "Connection lost — reconnect to keep listening";
                  setError(message);
                  usePlayer.getState().setError(message);
                });
                nativeErrorCleanupRef.current = errorCleanup;
                if (!isCurrentTrack()) {
                  cleanup();
                  await stopNative(track!.id).catch(() => {});
                  return;
                }
                // Lock-screen/shade skip buttons (patched plugin event —
                // stock builds never fire). Guarded to the live asset so a
                // late event can't skip a newer selection.
                const skipCleanup = await onNativeSkip(track!.id, (direction) => {
                  if (currentTrackIdRef.current !== track!.id) return;
                  const st = usePlayer.getState();
                  if (direction === "next") st.skipNext();
                  else st.skipPrev();
                });
                if (!isCurrentTrack()) {
                  cleanup();
                  skipCleanup();
                  await stopNative(track!.id).catch(() => {});
                  return;
                }
                // Native engine drives position now (the HTML element has no
                // src on this path): mirror position + duration into the store
                // so progress bars, seek, and previews keep working.
                const timeCleanup = await onNativeTimeUpdate(track!.id, (seconds) => {
                  if (currentTrackIdRef.current !== track!.id) return;
                  const st = usePlayer.getState();
                  // One-shot mid-track recovery: the first tick after an
                  // error-retry reload rewinds to where the engine died, so
                  // the song continues instead of restarting from 0. Only a
                  // rewind INTO the remaining track actually seeks — a
                  // position at/past the end just lets the reload finish
                  // naturally (complete → skip, same as the user left it).
                  const resumeAt = resumeAtRef.current;
                  if (resumeAt && resumeAt.trackId === track!.id) {
                    resumeAtRef.current = null;
                    const dur = durationRef.current;
                    if (
                      resumeAt.seconds > 1 &&
                      (!dur || resumeAt.seconds < dur - 1)
                    ) {
                      seekNative(track!.id, resumeAt.seconds).catch(() => {});
                      setProgress(Math.floor(resumeAt.seconds));
                      return;
                    }
                  }
                  if (st.isPreview && seconds >= 15) {
                    // Backstop for the wall-clock timer: previews flow onward,
                    // never stop on an error (repeat-one replays).
                    if (st.repeat === "one") {
                      seekNative(track!.id, 0).catch(() => {});
                      return;
                    }
                    st.skipNext();
                    return;
                  }
                  setProgress(Math.floor(seconds));
                });
                // Shade/lock-screen play & pause (WESU PATCH): the plugin
                // applies the action natively and announces it — the store
                // follows instantly instead of inferring from stale ticks
                // (which mistook re-buffers for pauses). markNativeCommand
                // arms the reconciler's grace so the flip can't be undone.
                const remoteStateCleanup = await onNativeRemotePlayState(
                  track!.id,
                  (state) => {
                    if (currentTrackIdRef.current !== track!.id) return;
                    markNativeCommand();
                    if (usePlayer.getState().playing !== (state === "play")) {
                      usePlayer.setState({ playing: state === "play" });
                    }
                  },
                );
                getNativeDuration(track!.id)
                  .then((d) => {
                    if (d && currentTrackIdRef.current === track!.id) {
                      setAudioDuration(d);
                      durationRef.current = d;
                      usePlayer.getState().setTrackDuration(d);
                    }
                  })
                  .catch(() => {});
                nativeCleanupRef.current = () => {
                  cleanup();
                  skipCleanup();
                  timeCleanup();
                  remoteStateCleanup();
                };
                return;
              } // preloaded
            } // nativeViable
          } // _nativeAvailable
        } // isNative

        // Native availability can resolve WHILE this web-path load was
        // awaiting (first-run probe, cold-start platform flip): the native
        // branch owns playback now, so abandon the element entirely. This
        // late web run is what re-attached a real signed URL to the
        // <audio> element under live native playback — two engines playing
        // the same song at once (the element kept rendering after the
        // engine paused, then died when its clip ended → "stops by itself
        // a few seconds in").
        if (isNativeRef.current && _nativeAvailable) return;

        // Attach event-driven loading state so the spinner clears the moment
        // the browser reports the media is ready — not just when play() resolves.
        const cleanupEvents = () => {
          audio.removeEventListener("canplay", onCanPlay);
          audio.removeEventListener("playing", onPlaying);
          audio.removeEventListener("play", onPlay);
          audio.removeEventListener("error", onError);
          audio.removeEventListener("waiting", onWaiting);
          audio.removeEventListener("stalled", onWaiting);
          if (audioEventsCleanupRef.current === cleanupEvents) {
            audioEventsCleanupRef.current = null;
          }
        };
        const onCanPlay = () => {
          if (isCurrentTrack()) {
            setLoading(false);
            // A web-path run that resolved late (or its retry pass) can leave
            // this listener attached after the native branch took over. When
            // the element's canplay finally fires, playing is true — and the
            // old code started the element UNDER the live native engine:
            // two engines on one song, the element kept rendering after the
            // engine paused, then died at its clip end ("stops by itself a
            // few seconds in"). Native owns playback → detach and defer.
            if (isNativeRef.current && _nativeAvailable && nativeCleanupRef.current) {
              try {
                audio.pause();
                audio.removeAttribute("src");
                audio.load();
              } catch {
                /* ignore — element already empty */
              }
              return;
            }
            if (
              usePlayer.getState().playing &&
              audio.paused &&
              audio.src &&
              !audio.src.startsWith("data:")
            ) {
              audio.play().catch(() => {});
            }
          }
        };
        const onWaiting = () => {
          // Mid-song buffering on slow Zambian data: show Loading… again
          // instead of a frozen Pause icon. Cleared by canplay/playing.
          if (isCurrentTrack() && usePlayer.getState().playing) setLoading(true);
        };
        const onPlay = () => {
          if (isCurrentTrack()) setLoading(false);
        };
        const onPlaying = () => {
          if (!isCurrentTrack()) return;
          setLoading(false);
          // Log the play to build a personalized "Recently Played" shelf.
          if (user && !previewMode && trackedHistoryTrackRef.current !== track!.id) {
            trackedHistoryTrackRef.current = track!.id;
            recordPlayFn({ data: { song_id: track!.id, progress_seconds: 0 } }).catch(() => {});
          }
        };
        const onError = () => {
          if (!isCurrentTrack()) return;
          cleanupEvents();
          setLoading(false);
          setAudioUrl(null);
          // Evict BEFORE showing the error. Only the native path used to drop
          // a cached signed URL on failure, so on the web a dead URL (expired,
          // 403) stayed cached for its full TTL: pressing play re-read the same
          // URL, burned both retries and failed identically — three taps and no
          // recovery for up to 15 minutes.
          evictCachedAudioUrlForUser(track!.id, user?.id ?? null);
          setError("Failed to load audio. Please try again.");
          usePlayer.getState().setError("Failed to load audio. Please try again.");
          // Deliberately NOT togglePlay(): with the store error set, that is a
          // retry, not a pause — it would flip playing straight back to true
          // and reload the same track. The native path leaves playing true on
          // purpose so the button reads as "tap to try again"; do the same.
        };
        audio.addEventListener("canplay", onCanPlay);
        audio.addEventListener("play", onPlay);
        audio.addEventListener("playing", onPlaying);
        audio.addEventListener("error", onError);
        audio.addEventListener("waiting", onWaiting);
        audio.addEventListener("stalled", onWaiting);
        audioEventsCleanupRef.current = cleanupEvents;

        // COLD-START GATE (synchronous — the checks above read React state,
        // which still says "web" on the first render inside the Capacitor
        // shell; the hook flips only after mount). A web-path run that
        // resolved its signed URL in that window attached it HERE and
        // started a second engine beside the live native one (Chromium
        // AudioFocusDelegate + AAudio stream beside ExoPlayer — the +1.4s
        // focus dance in the 09:39 device run). Ask the bridge directly:
        // on true, drop the listeners and leave the element untouched; the
        // native flip re-runs this effect through the engine.
        if (
          typeof window !== "undefined" &&
          (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
            .Capacitor?.isNativePlatform?.()
        ) {
          cleanupEvents();
          audioEventsCleanupRef.current = null;
          return;
        }

        // Paused restore must not download the whole track (see
        // preloadModeFor); a playing selection buffers fully.
        audio.preload = preloadModeFor(usePlayer.getState().playing, connectionHints());
        audio.src = url;
        audio.volume = muted ? 0 : volume;
        // The source is now attached, so mobile controls can safely enable
        // pause/play even if autoplay is blocked by the browser.
        setAudioUrl(url);
        try {
          if (usePlayer.getState().playing) {
            await audio.play();
          }
          setLoading(false);
        } catch (playErr) {
          setLoading(false);
          if ((playErr as DOMException)?.name === "NotAllowedError") {
            // Keep playing: true! Do NOT kill playback state.
            // When user taps anywhere on the document or canplay arrives, it will immediately play.
          } else {
            throw playErr;
          }
        }

        if (!isCurrentTrack()) return;
      } catch (err) {
        if (!isCurrentTrack()) return;
        if (retries < 2) {
          retries++;
          // Clear stale event handlers before retrying or they duplicate.
          audioEventsCleanupRef.current?.();
          audioEventsCleanupRef.current = null;
          await new Promise((r) => setTimeout(r, 1000));
          return loadUrl();
        }
        setLoading(false);
        setAudioUrl(null);
        // Never surface the raw error: it is whatever the browser or the
        // signed-URL endpoint threw, which can contain the expiring media URL
        // and is never actionable for a listener. Log it, show plain words.
        console.error("[player] load failed", err);
        // A load that fails after retries usually failed BECAUSE the URL was
        // stale. Drop it so the next tap resolves a fresh signed URL instead
        // of replaying a dead one for the rest of the cache TTL.
        evictCachedAudioUrlForUser(track!.id, user?.id ?? null);
        setError("Couldn't play this track. Check your connection and try again.");
        usePlayer
          .getState()
          .setError("Couldn't play this track. Check your connection and try again.");
        // No togglePlay here either: the store error makes it a retry, which
        // would immediately reload the URL we just discarded.
      }
    }
    loadUrl();
    // selectionId (not the track id) drives reloads so same-song
    // re-selections can't be swallowed by the "same id" early-return.
    // isNative included: the web→native cold-start flip re-resolves an
    // HTML-loaded track through the native engine (notification +
    // background), guarded by the flip check above so steady state never
    // reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id, selectionId, retryNonce, storeRetryNonce, user?.id, isNative]);

  // Backfill missing cover art for the current track + queue. Not every
  // play entry point builds a complete track object, so some queue rows
  // arrive with coverUrl undefined and render the placeholder ("sometimes
  // no cover"). One batched lookup fills them all — including duplicates,
  // which share the same song id.
  useEffect(() => {
    const missing = new Set<string>();
    if (track && !track.coverUrl) missing.add(track.id);
    for (const t of queue) {
      if (!t.coverUrl) {
        missing.add(t.id);
        if (missing.size >= 100) break;
      }
    }
    if (missing.size === 0) return;
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase
          .from("songs")
          .select("id,cover_url")
          .in("id", [...missing]);
        if (cancelled || !data) return;
        const map: Record<string, string> = {};
        for (const r of data as any[]) {
          if (r?.id && r?.cover_url) map[r.id] = r.cover_url;
        }
        if (!cancelled && Object.keys(map).length > 0) {
          usePlayer.getState().hydrateTrackCovers(map);
        }
      } catch {
        /* covers are decorative — never break playback for them */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id, selectionId, queue]);

  // Sync playing state
  useEffect(() => {
    const audio = getAudio();
    if (!track) return;
    async function syncPlayState() {
      if (!track) return;
      // While the new URL is still resolving, never touch the element: the
      // src is either empty or belonged to the previous song. Touching it
      // here is what resumed the OLD song on every track change.
      if (track.audioUrl === undefined) return;
      // Pressing play on a failed track retries resolution instead of
      // sitting silent on a dead source. The load effect clears `error` when
      // the retry starts, and the error path below drops `playing` on
      // failure, so this can't loop by itself.
      if (playing && track.audioUrl === null && error) {
        setRetryNonce((n) => n + 1);
        return;
      }
      if (isNative && _nativeAvailable && nativeCleanupRef.current) {
        // Pause → play on a live native asset is a resume (play() would
        // restart it). Both stamp the command clock for the reconciler.
        // A refused start (asset unloaded out-of-band) recovers via retry.
        if (playing) {
          const ok = await resumeNative(track.id).catch(() => false);
          if (!ok) noteNativeStartFailure();
        } else await pauseNative(track.id).catch(() => {});
        return;
      }
      // Native plugin available but the engine isn't wired yet (still
      // loading): NEVER fall through to the element — a stale real src on
      // it would start a SECOND engine beside ExoPlayer. Silence here is
      // correct; the engine finishes loading and plays.
      if (isNative && _nativeAvailable) return;
      if (playing && audio.paused && audio.src) {
        // Play was pressed: full buffering from here (the paused restore
        // only fetched metadata / nothing on a metered connection).
        audio.preload = "auto";
        // If preview has ended, replay from 0
        if (usePlayer.getState().isPreview && audio.currentTime >= 15) {
          audio.currentTime = 0;
          setProgress(0);
        }
        audio.play().catch((err) => {
          if (err?.name === "AbortError") return;
          console.error("Audio play error:", err);
          if (usePlayer.getState().playing) usePlayer.getState().togglePlay();
        });
      } else if (!playing && !audio.paused) {
        audio.pause();
      }
    }
    syncPlayState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, track, isNative, error]);

  // Progress + duration + ended
  useEffect(() => {
    const audio = getAudio();
    const onTimeUpdate = () => {
      const current = audio.currentTime || 0;
      if (usePlayer.getState().isPreview && current >= 15) {
        // Previews flow into the next track like Spotify — never stop on
        // an error. Repeat-one replays the same preview.
        const st = usePlayer.getState();
        if (st.repeat === "one") {
          audio.currentTime = 0;
          setProgress(0);
          return;
        }
        st.skipNext();
        return;
      }
      setProgress(Math.floor(current));
    };
    const onMeta = () => {
      setAudioDuration(audio.duration || 0);
      durationRef.current = audio.duration || 0;
      // Fill the track's duration so mobile bars/seek work even when the
      // queue entry was built without one.
      if (audio.duration && Number.isFinite(audio.duration)) {
        usePlayer.getState().setTrackDuration(audio.duration);
      }
    };
    const onEnded = () => {
      // Only REAL media may drive end-of-track. On native the element keeps
      // the silent unlock placeholder as its src forever (the engine plays
      // via ExoPlayer), and priming replays that placeholder on every resume
      // and every skip — its "ended" event used to reach skipNext() here,
      // which with a single-track queue stopped playback right after start
      // ("plays for a second then pauses") and re-primed the clip in an
      // endless ended→skip→prime loop, one phantom play-history write per
      // loop. Native reports real completions via onNativeComplete instead.
      if (!audio.src || audio.src.startsWith("data:")) return;
      const st = usePlayer.getState();
      if (track && user && !isPreview) {
        updatePlayProgressFn({
          data: {
            song_id: track.id,
            progress_seconds: Math.floor(audio.currentTime || audio.duration || 0),
          },
        }).catch(() => {});
        incrementFn({ data: { song_id: track.id } }).catch(() => {});
      }
      if (st.repeat === "one") {
        audio.currentTime = 0;
        audio.play().catch((err) => {
          console.error("Audio replay error:", err);
        });
        return;
      }
      st.skipNext();
    };
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("ended", onEnded);
    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("ended", onEnded);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id, isPreview]);

  // Stall watchdog (HTML engine): a dead buffer fires NO event on some
  // WebViews — the element sits in stalled/waiting forever with the spinner
  // spinning. Every 2.5s: if the store says playing, real media is attached,
  // we are past the load grace window, and the position has not ticked in
  // 15s, give this asset ONE silent repair — pause, remember the position,
  // reload the source, re-seek, play. Keeping the position is the whole
  // point: retry() would restart the song at 0 and drop everything the
  // listener was hearing.
  // The native engine drives assets with no HTML src on this element, so the
  // src guard makes the watchdog a no-op there by construction — the native
  // side has its own reconciler.
  useEffect(() => {
    const audio = getAudio();
    const state = {
      pos: -1,
      lastProgressAt: Date.now(),
      readyAt: Date.now(),
      sel: "",
      recovered: false,
    };
    // Load-complete marked by the element actually SOUNDING — the honest
    // asset-ready moment. NOTE: `recovered` deliberately does NOT reset
    // here; the recovery's own reload fires "playing" too, and resetting it
    // would turn a permanently-dead asset into an infinite repair loop. One
    // silent repair per ASSET: recovered clears only when the track changes.
    const markPlaying = () => {
      state.readyAt = Date.now();
    };
    audio.addEventListener("playing", markPlaying);
    const timer = window.setInterval(() => {
      if (!track) return;
      if (state.sel !== track.id) {
        state.sel = track.id;
        state.pos = -1;
        state.lastProgressAt = Date.now();
        state.readyAt = Date.now();
        state.recovered = false;
        return;
      }
      const store = usePlayer.getState();
      // Silent unlock placeholder src must never trip the watchdog: priming
      // plays it while paused forever, and "no progress" is its DUTY.
      const hasRealSrc = !!audio.src && !audio.src.startsWith("data:");
      const pos = Math.floor(audio.currentTime || 0);
      if (pos !== state.pos) {
        state.pos = pos;
        state.lastProgressAt = Date.now();
      }
      if (
        stallDecision({
          playing: store.playing,
          paused: audio.paused,
          hasRealSrc,
          msSinceProgress: Date.now() - state.lastProgressAt,
          sinceLoadMs: Date.now() - state.readyAt,
          recoveredOnce: state.recovered,
        }) !== "recover"
      ) {
        return;
      }
      state.recovered = true;
      const saved = audio.currentTime || 0;
      watchdogRecoveringRef.current = true;
      const resume = (event: Event) => {
        watchdogRecoveringRef.current = false;
        audio.removeEventListener("canplay", resume);
        audio.removeEventListener("error", fail);
        try {
          if (event.type === "canplay" && usePlayer.getState().playing) {
            // Position restored BEFORE the play so the listener hears the
            // frame they left at, not the song's opening.
            audio.currentTime = saved;
            audio.play().catch(() => {});
          }
        } catch {
          /* detached element / no src — nothing a watchdog can do */
        }
      };
      const fail = () => {
        watchdogRecoveringRef.current = false;
        audio.removeEventListener("canplay", resume);
        audio.removeEventListener("error", fail);
        // The reload's own failure path (cache eviction + plain-words error)
        // owns the story from here; the watchdog has no second move.
      };
      audio.addEventListener("canplay", resume);
      audio.addEventListener("error", fail);
      try {
        // pause before load() keeps any playing-state listeners from seeing
        // a middle state and flipping the store.
        audio.pause();
        audio.load();
      } catch {
        watchdogRecoveringRef.current = false;
        audio.removeEventListener("canplay", resume);
        audio.removeEventListener("error", fail);
      }
    }, 2500);
    return () => {
      audio.removeEventListener("playing", markPlaying);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id]);

  // External interruption sync: phone calls, other apps, and the OS pause
  // the element WITHOUT going through the store. Adopt that truth so the
  // UI never shows playing-while-silent (or vice versa). Guards exclude
  // every engine-initiated transition: the engine always flips the store
  // synchronously before touching the element, and always clears src when
  // killing a track — so a pause event with playing=true and a real src
  // can only come from outside.
  useEffect(() => {
    const audio = getAudio();
    // Real media attached (not the silent unlock placeholder). Blob URLs
    // count — that's offline vault playback. Empty on the native path,
    // which has its own reconciler.
    const hasRealSrc = () => !!audio.src && !audio.src.startsWith("data:");
    const onExternalPause = () => {
      const st = usePlayer.getState();
      if (st.playing && hasRealSrc() && !audio.ended && !watchdogRecoveringRef.current) {
        usePlayer.setState({ playing: false, progressSeconds: Math.floor(audio.currentTime || 0) });
      }
    };
    const onExternalPlay = () => {
      const st = usePlayer.getState();
      if (!st.playing && hasRealSrc() && currentTrackIdRef.current === st.track?.id) {
        usePlayer.setState({ playing: true });
      }
    };
    audio.addEventListener("pause", onExternalPause);
    audio.addEventListener("play", onExternalPlay);
    return () => {
      audio.removeEventListener("pause", onExternalPause);
      audio.removeEventListener("play", onExternalPlay);
    };
  }, []);

  // Volume
  useEffect(() => {
    getAudio().volume = muted ? 0 : volume;
    if (isNative && _nativeAvailable && currentTrackIdRef.current && nativeCleanupRef.current) {
      setNativeVolume(currentTrackIdRef.current, muted ? 0 : volume).catch(() => {});
    }
  }, [volume, muted, isNative, track?.id]);

  // Bridge store seeks onto the native engine (the store only drives the
  // HTML element, which has no src on the native path).
  useEffect(() => {
    if (!isNative) return;
    setNativeSeekHook((seconds) => {
      const id = currentTrackIdRef.current;
      if (_nativeAvailable && id && nativeCleanupRef.current) {
        seekNative(id, seconds).catch(() => {});
      }
    });
    return () => setNativeSeekHook(null);
  }, [isNative]);

  // Background-playback survival (Spotify-style): while a track plays and
  // the app is backgrounded, hold the foreground service so swiping away
  // doesn't kill music on strict phones. Up front the player notification
  // suffices (no duplicate); on pause/exit the service is released, and a
  // native watchdog self-stops it if the WebView dies mid-session.
  useEffect(() => {
    if (!isNative) return;
    let cancelled = false;
    let appActive: boolean | null = true;
    const sync = () => {
      if (cancelled) return;
      const st = usePlayer.getState();
      void setPlaybackServiceActive(shouldRunPlaybackService(st.playing, !!st.track, appActive));
      // Android 13+ needs POST_NOTIFICATIONS for the shade/lock-screen
      // player, and the system only prompts in the foreground — so ask once,
      // the first time a track actually plays here. No-op everywhere else.
      if (st.playing && st.track && appActive === true) {
        void ensurePlaybackNotificationPermission();
      }
    };
    sync();
    let removeListener: (() => void) | undefined;
    (async () => {
      try {
        const { App } = await import("@capacitor/app");
        const handle = await App.addListener("appStateChange", ({ isActive }) => {
          appActive = isActive;
          sync();
        });
        removeListener = () => handle.remove();
      } catch {
        /* web fallback: not native, already returned */
      }
    })();
    return () => {
      cancelled = true;
      removeListener?.();
    };
  }, [isNative, track?.id, playing]);

  // Remote-control reconciler: notification / lock-screen buttons drive the
  // native player directly, bypassing the store. Poll the native truth and
  // adopt it — so the in-app UI never disagrees with what's audible.
  // 1s cadence: a shade tap must reflect in-app almost instantly
  // (Spotify-like); our own commands re-stamp the clock (including every
  // play-retry attempt), so the 1.5s grace still can't flap the UI.
  useEffect(() => {
    if (!isNative || !track) return;
    const timer = setInterval(async () => {
      try {
        const id = currentTrackIdRef.current;
        // Keyed on the live selection: same-song A→B→A must never adopt
        // the old asset's truth.
        if (!id || id !== track.id || currentSelectionRef.current !== selectionId) return;
        if (!nativeCleanupRef.current) return;
        const st = usePlayer.getState();
        const nativePlaying = await isNativePlaying(id);
        if (nativePlaying === true) nativeSeenPlayingRef.current = selectionId;
        if (nativePlaying === null) {
          // Unknown (bridge hiccup — or the asset vanished via
          // notification-STOP/dismiss, which emits no event). Count
          // consecutive nulls per selection and adopt paused only when
          // persistence proves it isn't transient.
          const streak = nativeNullStreakRef.current;
          if (streak.sel !== selectionId) {
            streak.sel = selectionId;
            streak.n = 0;
          }
          streak.n += 1;
          // Fresh position ticks prove the ENGINE is alive: bridge nulls
          // while it renders are transport hiccups, not truth. The 09:39
          // device run — engine READY and ticking, then 4 bridge nulls in a
          // row while the WebView main thread was busy — was adopted as a
          // "user pause" and the engine was killed 4s in (the last open gap
          // in the "stops by itself a few seconds in" chain). Reset the
          // streak while ticks are recent; a real pause/STOP stops the
          // ticks, so this only delays adoption by the stale-tick window.
          if (Date.now() - getLastNativeTimeUpdateAt() < 8000) {
            streak.n = 0;
            return;
          }
          if (
            shouldAdoptNullAsPaused({
              nullStreak: streak.n,
              storePlaying: st.playing,
              sinceCommandMs: Date.now() - getLastNativeCommandAt(),
              sinceLoadMs: Date.now() - loadStartedAtRef.current,
            })
          ) {
            usePlayer.setState({ playing: false });
            streak.n = 0;
          }
          return;
        }
        nativeNullStreakRef.current = { sel: selectionId, n: 0 };
        // Still buffering on a slow network (never seen playing, inside the
        // start window): skip this tick rather than flapping to paused.
        // Shade pauses during the window apply once it elapses.
        // ALSO skip while the engine is demonstrably rendering: ExoPlayer's
        // isPlaying drops to false during EVERY mid-track re-buffer, and a
        // slow chunk boundary past the 10s start window used to be adopted
        // as a user pause — killing playback seconds into a song. Fresh
        // position ticks prove the engine is alive, so a false there is a
        // buffering blip, not a shade pause. A real pause stops the ticks,
        // so adoption only waits one tick (~1s).
        if (nativePlaying === false) {
          // 8s, not 2.5s: engines stop ticking through long re-buffers on
          // slow networks (a stall can run 5-10s mid-song), and adopting
          // such a blip as a user pause paused the engine mid-buffer — the
          // "stops by itself a few seconds in" report. On Android the
          // RemoteAudioAsset patch now keeps ticking THROUGH buffering, so
          // a stale-tick pause is unambiguous; this wider window is the
          // belt for engines that can't (iOS/AVPlayer).
          const engineAlive = Date.now() - getLastNativeTimeUpdateAt() < 8000;
          if (
            engineAlive ||
            (nativeSeenPlayingRef.current !== selectionId &&
              Date.now() - loadStartedAtRef.current < 10000)
          ) {
            return;
          }
        }
        if (
          shouldSyncPlaying(st.playing, nativePlaying, Date.now(), getLastNativeCommandAt(), 1500)
        ) {
          usePlayer.setState({ playing: !!nativePlaying });
          // Adopt position on both transitions: without it a shade-pause
          // freezes the progress bar at a stale value.
          const pos = await getNativeCurrentTime(id);
          if (pos !== null && currentTrackIdRef.current === id) {
            st.setProgress(Math.floor(pos));
          }
        }
      } catch {
        /* never break playback for telemetry */
      }
    }, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNative, track?.id, selectionId]);

  // MediaSession — lock-screen / notification controls for WEB.
  // On native the @capgo/native-audio plugin owns the shade with real
  // transport buttons (play/pause/stop wired in Java, working even with a
  // dead WebView). A second WebView MediaSession would ALSO post controls —
  // but its handlers are JS, so backgrounded/throttled they silently eat
  // taps and feel exactly like "notification buttons not working". Skip it
  // whenever the native engine is available (or not yet probed — it ships
  // in our APK); the HTML fallback path (plugin provably absent) still
  // gets MediaSession.
  // Artwork must be a renderable URL: raw DB storage paths are not, so the
  // cover is resolved exactly like <StorageImage> does. Without this the
  // lock screen shows controls with no art.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (typeof window === "undefined" || !("mediaSession" in navigator)) return;
        if (!track || (isNative && _nativeAvailable !== false)) {
          // No track: clear stale handlers so lock-screen buttons can't
          // resurrect playback after exit. Native: the plugin owns the
          // shade — clear anything a pre-flip (web-assumed) run installed,
          // so throttled-JS duplicates can never exist (the old deps lacked
          // isNative, so every app cold start kept them for the track).
          try {
            for (const action of [
              "play",
              "pause",
              "previoustrack",
              "nexttrack",
              "seekbackward",
              "seekforward",
              "seekto",
            ] as const) {
              navigator.mediaSession.setActionHandler(action, null);
            }
            navigator.mediaSession.metadata = null;
          } catch {
            /* ignore */
          }
          return;
        }
        let artwork: string | undefined;
        try {
          const resolved = await resolveImageUrl("album-art", track.coverUrl);
          if (!cancelled && resolved) artwork = resolved;
        } catch {
          /* covers are decorative — never break playback for them */
        }
        if (cancelled) return;
        navigator.mediaSession.metadata = new (window as any).MediaMetadata({
          title: track.title,
          artist: track.artistName,
          artwork: artwork ? [{ src: artwork, sizes: "512x512" }] : [],
        });
        const st = () => usePlayer.getState();
        navigator.mediaSession.setActionHandler("play", () => {
          if (!st().playing) st().togglePlay();
        });
        navigator.mediaSession.setActionHandler("pause", () => {
          if (st().playing) st().togglePlay();
        });
        navigator.mediaSession.setActionHandler("previoustrack", () => st().skipPrev());
        navigator.mediaSession.setActionHandler("nexttrack", () => st().skipNext());
        navigator.mediaSession.setActionHandler("seekbackward", (details) => {
          const skip = details.seekOffset || 10;
          st().seekTo(Math.max(0, st().progressSeconds - skip));
        });
        navigator.mediaSession.setActionHandler("seekforward", (details) => {
          const skip = details.seekOffset || 10;
          st().seekTo(st().progressSeconds + skip);
        });
        navigator.mediaSession.setActionHandler("seekto", (details) => {
          const audio = getAudio();
          if (details.seekTime != null) {
            // Route through the store FIRST: it clamps to the real duration.
            // Writing audio.currentTime directly (as this did) let the OS send
            // an out-of-range value, which throws InvalidStateError on some
            // engines and left `playing: true` on a dead element.
            st().seekTo(details.seekTime);
            if (audio && audio.src && !audio.src.startsWith("data:")) {
              const dur = Number.isFinite(audio.duration) ? (audio.duration as number) : 0;
              const target =
                dur > 0
                  ? Math.max(0, Math.min(details.seekTime, dur))
                  : Math.max(0, details.seekTime);
              try {
                audio.currentTime = target;
              } catch {
                /* the store already applied a safe position */
              }
            }
          }
        });
        try {
          (navigator.mediaSession as any).playbackState = st().playing ? "playing" : "paused";
        } catch {
          /* older implementations */
        }
        // Update positionState periodically for lock-screen progress.
        // On the native path the HTML element has no src/duration, so feed
        // the last known native duration + store position instead.
        const updatePosition = () => {
          try {
            const audio = getAudio();
            if (audio && audio.duration && Number.isFinite(audio.duration)) {
              navigator.mediaSession.setPositionState({
                duration: audio.duration,
                playbackRate: audio.playbackRate,
                position: Math.min(audio.currentTime, audio.duration),
              });
              return;
            }
            const dur = durationRef.current;
            const pos = usePlayer.getState().progressSeconds;
            if (dur > 0 && Number.isFinite(dur)) {
              navigator.mediaSession.setPositionState({
                duration: dur,
                playbackRate: 1,
                position: Math.min(pos, dur),
              });
            }
          } catch {
            /* ignore */
          }
        };
        const audio = getAudio();
        audio?.addEventListener("timeupdate", updatePosition);
        // Remove the timeupdate listener when this track's session is replaced.
        const detach = () => audio?.removeEventListener("timeupdate", updatePosition);
        if (cancelled) detach();
        else trackSessionDetachRef.current = detach;
      } catch {
        /* ignore — unsupported browsers */
      }
    })();
    return () => {
      cancelled = true;
      trackSessionDetachRef.current?.();
      trackSessionDetachRef.current = null;
    };
  }, [track?.id, track?.title, track?.artistName, track?.coverUrl, isNative]);

  // Keep the lock-screen play/pause glyph in sync with the store (web only —
  // native glyphs are owned by the plugin notification).
  useEffect(() => {
    try {
      if (typeof window === "undefined" || !("mediaSession" in navigator)) return;
      if (isNative && _nativeAvailable !== false) return;
      (navigator.mediaSession as any).playbackState = !track
        ? "none"
        : playing
          ? "playing"
          : "paused";
    } catch {
      /* ignore — unsupported browsers */
    }
  }, [playing, track?.id, isNative]);

  // Resume playback on user gesture if browser deferred autoplay
  useEffect(() => {
    const handleGestureResume = () => {
      const st = usePlayer.getState();
      const audio = getAudio();
      if (st.playing && audio && audio.paused && audio.src && !audio.src.startsWith("data:")) {
        audio.play().catch(() => {});
      }
    };
    window.addEventListener("pointerdown", handleGestureResume, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", handleGestureResume);
    };
  }, []);

  // Tab-switch / lock / minimize resync: background throttling freezes
  // timeupdate (progress UI goes stale) and some browsers suspend the
  // element. On return, snap progress to the element and restart playback
  // the store still believes in.
  useEffect(() => {
    const handleVisible = () => {
      if (document.visibilityState !== "visible") return;
      const st = usePlayer.getState();
      const audio = getAudio();
      if (!audio || !audio.src || audio.src.startsWith("data:")) return;
      try {
        st.setProgress(Math.floor(audio.currentTime || 0));
      } catch {
        /* ignore */
      }
      if (st.playing && audio.paused && !audio.ended && currentTrackIdRef.current) {
        audio.play().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", handleVisible);
    window.addEventListener("focus", handleVisible);
    return () => {
      document.removeEventListener("visibilitychange", handleVisible);
      window.removeEventListener("focus", handleVisible);
    };
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (currentTrackIdRef.current) {
        stopNative(currentTrackIdRef.current).catch(() => {});
      }
      audioEventsCleanupRef.current?.();
      nativeCleanupRef.current?.();
      dropNativeTempFiles();
      if (previewTimerRef.current) {
        clearTimeout(previewTimerRef.current);
      }
      // Never destroy the shared singleton's src on unmount — the bar stays
      // mounted across routes by design, and an error-boundary reset must not
      // wipe playback position. Pause only; exitSong() is the explicit stop.
      try {
        getAudio()?.pause();
      } catch {
        /* ignore */
      }
    };
  }, []);

  if (audioOnly) return null;
  if (!track) return null;

  const dur = isPreview ? 15 : audioDuration || track.durationSeconds || 0;
  const progressPct = dur > 0 ? Math.min((progressSeconds / dur) * 100, 100) : 0;

  function seek(e: React.MouseEvent<HTMLDivElement>) {
    if (!dur) return;
    const rect = e.currentTarget.getBoundingClientRect();
    // Extracted to @/lib/player-seek so it is testable. The inline version had a
    // copy in playerLogic.test.ts that could pass while this broke.
    const target = computeSeekTime(e.clientX, rect.left, rect.width, isPreview ? 15 : dur);
    // Route through the store so preview clamping + empty-src guards apply.
    usePlayer.getState().seekTo(target);
  }

  const VolIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;

  return (
    <>
      {/* Expanded Now Playing (desktop layout) */}
      {isExpanded && (
        <div className="fixed inset-0 bg-gradient-to-b from-background to-background/95 z-[100] flex flex-col">
          <div className="flex items-center justify-between p-4 border-b border-border">
            <button
              onClick={() => setIsExpanded(false)}
              className="p-2 -ml-2 text-muted-foreground hover:text-foreground transition-colors"
              aria-label="Minimize player"
            >
              <Minimize2 className="size-5" />
            </button>
            <p className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
              Now Playing
            </p>
            <button
              onClick={() => {
                usePlayer.getState().exitSong();
                setIsExpanded(false);
              }}
              className="p-2 -mr-2 text-muted-foreground hover:text-foreground transition-colors"
              aria-label="Exit song"
            >
              <X className="size-5" />
            </button>
          </div>
          <div className="flex-1 flex overflow-hidden">
            {/* Left side: Full cover art */}
            <div className="flex-1 flex items-center justify-center p-8">
              <StorageImage
                bucket="album-art"
                path={track.coverUrl}
                alt={track.title}
                className="max-h-[70vh] w-auto rounded-lg overflow-hidden shadow-2xl bg-card object-contain"
              />
            </div>

            {/* Center: Controls */}
            <div className="w-96 flex flex-col justify-center p-6 space-y-6">
              <div className="flex items-start justify-between">
                <div className="flex-1 min-w-0">
                  {albumId ? (
                    <Link
                      to="/albums/$id"
                      params={{ id: albumId }}
                      onClick={() => setIsExpanded(false)}
                      className="block hover:underline"
                    >
                      <h2 className="text-2xl font-bold truncate">{track.title}</h2>
                    </Link>
                  ) : artistId ? (
                    <Link
                      to="/artists/$id"
                      params={{ id: artistId }}
                      onClick={() => setIsExpanded(false)}
                      className="block hover:underline"
                    >
                      <h2 className="text-2xl font-bold truncate">{track.title}</h2>
                    </Link>
                  ) : (
                    <h2 className="text-2xl font-bold truncate">{track.title}</h2>
                  )}
                  {artistId ? (
                    <Link
                      to="/artists/$id"
                      params={{ id: artistId }}
                      onClick={() => setIsExpanded(false)}
                      className="block text-lg text-muted-foreground truncate hover:text-foreground hover:underline"
                    >
                      {track.artistName}
                    </Link>
                  ) : (
                    <p className="text-lg text-muted-foreground truncate">{track.artistName}</p>
                  )}
                </div>
                {user && (
                  <button
                    onClick={toggleLike}
                    className="shrink-0 ml-4"
                    aria-label={liked ? "Unlike" : "Like"}
                  >
                    <Heart
                      className={`size-6 ${liked ? "fill-primary text-primary" : "text-muted-foreground"}`}
                    />
                  </button>
                )}
              </div>
              {isPreview && trackPrice > 0 && (
                <Link
                  to="/checkout"
                  search={{ item: "song", id: track.id }}
                  onClick={() => setIsExpanded(false)}
                  className="block w-full text-center py-3 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-300 font-semibold hover:bg-amber-500/30 transition-colors"
                >
                  Buy this track — ZMW {trackPrice.toFixed(2)}
                </Link>
              )}
              <div className="space-y-2">
                <div
                  className="h-1.5 bg-muted rounded-full relative overflow-hidden cursor-pointer group"
                  onClick={seek}
                  role="slider"
                  aria-valuemin={0}
                  aria-valuemax={dur}
                  aria-valuenow={progressSeconds}
                  aria-label="Seek"
                >
                  <div
                    className="absolute left-0 top-0 h-full rounded-full bg-primary transition-all"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
                  <span>{dur > 0 ? fmt(progressSeconds) : "—:—"}</span>
                  <span>{dur > 0 ? fmt(dur) : "—:—"}</span>
                </div>
              </div>
              <div className="flex items-center justify-center gap-6">
                <button
                  onClick={toggleShuffle}
                  className={`transition-colors ${shuffle ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}
                  aria-label="Shuffle"
                >
                  <Shuffle className="size-5" />
                </button>
                <button
                  onClick={skipPrev}
                  className="text-muted-foreground hover:text-foreground"
                  aria-label="Previous"
                >
                  <SkipBack className="size-6" />
                </button>
                <button
                  // Never disabled: a stalled load would otherwise leave a
                  // dead button. Tapping pauses a pending load, or retries a
                  // failed one (retryNonce) via the play-state sync effect.
                  onClick={() => togglePlay()}
                  className="bg-foreground text-background p-4 rounded-full hover:scale-105 transition-transform"
                  aria-label={loading && playing ? `Loading ${track.title} — tap to pause` : playing ? "Pause" : "Play"}
                  aria-busy={(loading && playing) || undefined}
                  title={error ? "Retry" : undefined}
                >
                  {loading && playing ? (
                    <Loader2 className="size-6 animate-spin motion-reduce:animate-none" />
                  ) : playing ? (
                    <Pause className="size-6" />
                  ) : (
                    <Play className="size-6 ml-0.5" />
                  )}
                </button>
                <button
                  onClick={skipNext}
                  className="text-muted-foreground hover:text-foreground"
                  aria-label="Next"
                >
                  <SkipForward className="size-6" />
                </button>
                <button
                  onClick={cycleRepeat}
                  className={`transition-colors ${repeat !== "off" ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}
                  aria-label="Repeat"
                >
                  {repeat === "one" ? (
                    <Repeat1 className="size-5" />
                  ) : (
                    <Repeat className="size-5" />
                  )}
                </button>
              </div>
            </div>

            {/* Right side: Vertical volume and Queue */}
            <div className="w-20 border-l border-border bg-muted/20 flex flex-col">
              {/* Vertical volume slider */}
              <div className="flex-1 flex flex-col items-center justify-center py-8">
                <button
                  onClick={toggleMute}
                  className="mb-4 text-muted-foreground hover:text-foreground"
                  aria-label="Mute"
                >
                  <VolIcon className="size-5" />
                </button>
                <div className="h-48 w-1 bg-muted rounded-full relative">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={muted ? 0 : volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    className="absolute inset-0 w-full h-full appearance-none bg-transparent cursor-pointer"
                    style={{
                      WebkitAppearance: "slider-vertical",
                      accentColor: "hsl(var(--primary))",
                    }}
                    aria-label="Volume"
                  />
                  <div
                    className="absolute bottom-0 left-0 right-0 bg-primary rounded-full transition-all"
                    style={{ height: `${(muted ? 0 : volume) * 100}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Far right: Queue */}
            <div className="w-96 border-l border-border bg-muted/20 p-6 overflow-y-auto">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold">Queue</h3>
                <span className="text-sm text-muted-foreground">{queue.length} songs</span>
              </div>
              {queue.length === 0 ? (
                <p className="text-sm text-muted-foreground">Queue is empty</p>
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
                      className={`w-full flex items-center gap-3 p-2 rounded-lg transition-colors ${
                        index === queueIndex ? "bg-primary/10" : "hover:bg-accent"
                      }`}
                    >
                      <StorageImage
                        bucket="album-art"
                        path={queueTrack.coverUrl}
                        alt={queueTrack.title}
                        className="size-10 rounded overflow-hidden bg-card object-cover"
                      />
                      <div className="flex-1 min-w-0 text-left">
                        <p
                          className={`text-sm font-medium truncate ${index === queueIndex ? "text-primary" : ""}`}
                        >
                          {queueTrack.title}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">
                          {queueTrack.artistName}
                        </p>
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
          </div>
          {error && (
            <div className="p-4 text-sm text-center border-t border-border">
              <p className="text-destructive">{error}</p>
              {error === OFFLINE_PLAY_MESSAGE && (
                <Link
                  to="/downloads"
                  className="mt-2 inline-block px-5 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold"
                >
                  My downloads
                </Link>
              )}
            </div>
          )}
        </div>
      )}

      {/* Desktop floating glass bar */}
      <div className="fixed bottom-3 inset-x-3 z-50">
        <div className="bg-obsidian/80 backdrop-blur-2xl border border-white/10 rounded-2xl shadow-[0_-2px_24px_rgba(0,0,0,0.5)] overflow-hidden">
          {isPreview && (
            <div className="flex items-center justify-between px-6 py-1.5 bg-amber-500/10 border-b border-amber-500/20 text-xs">
              <span className="flex items-center gap-1.5 text-amber-400">
                <Radio className="size-3" /> 15-second preview
              </span>
              <div className="flex items-center gap-3">
                {trackPrice > 0 && (
                  <Link
                    to="/checkout"
                    search={{ item: "song", id: track.id }}
                    className="font-semibold text-amber-400 hover:underline"
                  >
                    Buy this track — ZMW {trackPrice.toFixed(2)}
                  </Link>
                )}
              </div>
            </div>
          )}

          <div className="h-20 px-4 grid grid-cols-3 items-center gap-4">
            {/* Left: Track info */}
            <div className="flex items-center gap-3 min-w-0">
              <StorageImage
                bucket="album-art"
                path={track.coverUrl}
                alt={track.title}
                className="size-14 rounded-md overflow-hidden bg-card shrink-0 ring-1 ring-white/10 object-cover cursor-pointer"
                onClick={() => setIsExpanded(true)}
              />
              <div className="min-w-0 overflow-hidden">
                {albumId ? (
                  <Link
                    to="/albums/$id"
                    params={{ id: albumId }}
                    className="text-sm font-medium text-white truncate hover:underline block"
                  >
                    {track.title}
                  </Link>
                ) : artistId ? (
                  <Link
                    to="/artists/$id"
                    params={{ id: artistId }}
                    className="text-sm font-medium text-white truncate hover:underline block"
                  >
                    {track.title}
                  </Link>
                ) : (
                  <p
                    className="text-sm font-medium text-white truncate hover:underline cursor-pointer"
                    onClick={() => setIsExpanded(true)}
                  >
                    {track.title}
                  </p>
                )}

                {loading && playing ? (
                  <TrackLoading label />
                ) : artistId ? (
                  <Link
                    to="/artists/$id"
                    params={{ id: artistId }}
                    className="text-xs text-gray-300 truncate hover:text-white hover:underline block"
                  >
                    {track.artistName}
                  </Link>
                ) : (
                  <p className="text-xs text-gray-300 truncate">{track.artistName}</p>
                )}
              </div>
              <div className="flex items-center gap-2 relative z-10">
                {user && (
                  <button
                    onClick={toggleLike}
                    className="shrink-0 p-1.5 rounded-full hover:bg-white/10"
                    aria-label={liked ? "Unlike" : "Like"}
                  >
                    <Heart
                      className={`size-4 ${liked ? "fill-primary text-primary" : "text-gray-300 hover:text-white"}`}
                    />
                  </button>
                )}
                <ShareMenu
                  songId={track.id}
                  songTitle={track.title}
                  coverUrl={track.coverUrl}
                  artistId={artistId}
                  artistName={track.artistName}
                  albumId={albumId}
                  type="song"
                  className="relative z-20"
                />
              </div>
            </div>

            {/* Center: Controls + progress */}
            <div className="flex flex-col items-center gap-1.5 w-full">
              <div className="flex items-center gap-4">
                <button
                  onClick={toggleShuffle}
                  className={`transition-colors ${shuffle ? "text-primary" : "text-gray-300 hover:text-white"}`}
                  aria-label="Shuffle"
                  title="Shuffle"
                >
                  <Shuffle className="size-4" />
                </button>
                <button
                  onClick={skipPrev}
                  className="text-gray-300 hover:text-white"
                  aria-label="Previous"
                  title="Previous"
                >
                  <SkipBack className="size-4" />
                </button>
                <button
                  // Never disabled: a stalled load would otherwise leave a
                  // dead button (tap pauses pending / retries failed).
                  onClick={() => togglePlay()}
                  className="bg-white text-black p-2 rounded-full hover:scale-105 transition-transform"
                  aria-label={loading && playing ? `Loading ${track.title} — tap to pause` : playing ? "Pause" : "Play"}
                  aria-busy={(loading && playing) || undefined}
                  title={error ? "Retry" : undefined}
                >
                  {loading && playing ? (
                    <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
                  ) : playing ? (
                    <Pause className="size-4" />
                  ) : (
                    <Play className="size-4 ml-0.5" />
                  )}
                </button>
                <button
                  onClick={skipNext}
                  className="text-gray-300 hover:text-white"
                  aria-label="Next"
                  title="Next"
                >
                  <SkipForward className="size-4" />
                </button>
                <button
                  onClick={cycleRepeat}
                  className={`transition-colors ${repeat !== "off" ? "text-primary" : "text-gray-300 hover:text-white"}`}
                  aria-label="Repeat"
                  title={`Repeat: ${repeat}`}
                >
                  {repeat === "one" ? (
                    <Repeat1 className="size-4" />
                  ) : (
                    <Repeat className="size-4" />
                  )}
                </button>
              </div>
              <div className="w-full flex items-center gap-2">
                <span className="text-[10px] text-gray-300 tabular-nums w-8 text-right">
                  {fmt(progressSeconds)}
                </span>
                <div
                  className="flex-1 h-1 bg-gray-600 rounded-full relative overflow-hidden cursor-pointer group"
                  onClick={seek}
                  role="slider"
                  aria-valuemin={0}
                  aria-valuemax={dur}
                  aria-valuenow={progressSeconds}
                  aria-label="Seek"
                >
                  <div
                    className="absolute left-0 top-0 h-full rounded-full bg-white group-hover:bg-primary transition-colors"
                    style={{ width: `${progressPct}%` }}
                  />
                  <div
                    className="absolute top-1/2 -translate-y-1/2 size-3 rounded-full bg-white opacity-0 group-hover:opacity-100 transition-opacity"
                    style={{ left: `calc(${progressPct}% - 6px)` }}
                  />
                </div>
                <span className="text-[10px] text-gray-300 tabular-nums w-8">{fmt(dur)}</span>
              </div>
              {error && (
                <div className="w-full">
                  <p className="text-[10px] text-destructive truncate max-w-md">{error}</p>
                  {error === OFFLINE_PLAY_MESSAGE && (
                    <Link
                      to="/downloads"
                      className="text-[10px] font-semibold text-primary hover:underline"
                    >
                      My downloads
                    </Link>
                  )}
                </div>
              )}
            </div>

            {/* Right: Queue, volume, expand */}
            <div className="flex items-center justify-end gap-3">
              <Link
                to="/queue"
                className="text-gray-300 hover:text-white p-1.5 rounded-full hover:bg-white/10"
                aria-label="Queue"
                title="Queue"
              >
                <QueueIcon className="size-5" />
              </Link>
              <div className="flex items-center gap-2">
                <button
                  onClick={toggleMute}
                  className="text-gray-300 hover:text-white"
                  aria-label="Mute"
                >
                  <VolIcon className="size-4" />
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={muted ? 0 : volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  className="w-24 accent-white"
                  aria-label="Volume"
                />
              </div>
              <button
                onClick={() => setIsExpanded(true)}
                className="text-gray-300 hover:text-white p-1.5 rounded-full hover:bg-white/10"
                aria-label="Expand"
                title="Now playing"
              >
                <Maximize2 className="size-4" />
              </button>
              <button
                onClick={() => usePlayer.getState().exitSong()}
                className="text-gray-300 hover:text-white p-1.5 rounded-full hover:bg-white/10"
                aria-label="Close"
                title="Close player"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
