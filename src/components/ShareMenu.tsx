import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import {
  MoreVertical,
  Heart,
  ListMusic,
  Plus,
  User,
  Share2,
  Disc,
  Copy,
  Check,
  X,
  Flag,
  Ban,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/hooks/use-auth";
import { usePlayer } from "@/stores/player";
import { useSavedTrack } from "@/hooks/use-saved-track";
import { toast } from "sonner";
import { addToPlaylist, createPlaylist } from "@/lib/listener.functions";
import { getSongArtists } from "@/lib/music.functions";
import { friendlyError } from "@/lib/friendly-error";
import { copyTextToClipboard } from "@/lib/external-url";
import { supabase } from "@/integrations/supabase/client";
import { ReportDialog, useMyBlocks } from "@/components/ReportBlock";
import { toggleBlock } from "@/lib/moderation.functions";

/** How long a post-sign-in "add to playlist" intent stays valid. */
const PENDING_ADD_TTL_MS = 5 * 60 * 1000;

interface ShareMenuProps {
  songId?: string;
  songTitle?: string;
  coverUrl?: string | null;
  durationSeconds?: number | null;
  price?: number | null;
  albumId?: string;
  albumTitle?: string;
  artistId?: string;
  artistName?: string;
  playlistId?: string;
  playlistName?: string;
  type: "song" | "album" | "artist" | "playlist";
  icon?: "more" | "share";
}

export function ShareMenu({
  songId,
  songTitle,
  coverUrl,
  durationSeconds,
  price,
  albumId,
  albumTitle,
  artistId,
  artistName,
  playlistId,
  playlistName,
  type,
  className,
  icon = "more",
}: ShareMenuProps & { className?: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const [showPlaylistModal, setShowPlaylistModal] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [copied, setCopied] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const { blockedArtistIds } = useMyBlocks();
  const toggleBlockFn = useServerFn(toggleBlock);
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [isPositioned, setIsPositioned] = useState(false);
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const addToPlaylistFn = useServerFn(addToPlaylist);
  const createPlaylistFn = useServerFn(createPlaylist);
  const getSongArtistsFn = useServerFn(getSongArtists);
  const appendToQueue = usePlayer((s) => s.addToQueue);
  const { isSaved, toggle } = useSavedTrack(songId);

  const {
    data: playlists,
    error: playlistsError,
    isLoading: playlistsLoading,
  } = useQuery({
    // Its OWN key, deliberately not ["my-playlists", user.id].
    //
    // This picker only needs id and name, but /playlists and /library need the
    // full rows including playlist_songs. Sharing one key meant whichever query
    // refetched last won the cache: this one has no staleTime, so it always
    // refetched on mount and rewrote the shared entry as id/name-only. Both
    // pages then read `playlist.playlist_songs` as undefined and rendered every
    // playlist as "0 songs", with a disabled Play button and a blank cover.
    // AppleMusicSidebar already dodged this with "my-playlists-sidebar".
    queryKey: ["my-playlist-names", user?.id],
    queryFn: async () => {
      if (!user?.id) return [];
      const { data } = await supabase
        .from("playlists")
        .select("id, name")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
    enabled: !!user?.id,
    staleTime: 60_000,
  });

  const { data: songArtists } = useQuery({
    queryKey: ["song-artists", songId],
    queryFn: () => getSongArtistsFn({ data: { song_id: songId! } }),
    // Only needed for the menu items, so only fetch once the menu is open.
    // Eagerly this fired 3 queries per mounted ShareMenu, and a 30-track page
    // mounts 30 of them — 90 round-trips before the user tapped anything.
    enabled: !!songId && type === "song" && isOpen,
  });

  const addToPlaylistMutation = useMutation({
    mutationFn: addToPlaylistFn,
    onSuccess: (result, variables) => {
      qc.invalidateQueries({ queryKey: ["my-playlists"] });
      qc.invalidateQueries({ queryKey: ["my-playlist-names"] });
      qc.invalidateQueries({ queryKey: ["my-playlists-sidebar"] });
      qc.invalidateQueries({ queryKey: ["my-playlist-names"] });
      qc.invalidateQueries({ queryKey: ["playlist", variables.data.playlist_id] });
      // The dashboard counts playlists from its own query and has no staleTime,
      // so without this the stat and its "No playlists yet" copy stay stale
      // after a create.
      qc.invalidateQueries({ queryKey: ["my-overview"] });
      if (result?.alreadyInPlaylist) {
        toast.info("Song already in playlist");
      } else {
        toast.success("Added to playlist");
      }
      setNewPlaylistName("");
      setShowPlaylistModal(false);
    },
    // friendlyError, not `${error.message}`. The duplicate-add race loses on a
    // UNIQUE constraint and the raw Postgres text was landing in the toast.
    onError: (error) => toast.error(friendlyError(error)),
  });

  const createPlaylistMutation = useMutation({
    mutationFn: createPlaylistFn,
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["my-playlists"] });
      qc.invalidateQueries({ queryKey: ["my-playlist-names"] });
      qc.invalidateQueries({ queryKey: ["my-playlists-sidebar"] });
      qc.invalidateQueries({ queryKey: ["my-playlist-names"] });
      qc.invalidateQueries({ queryKey: ["my-overview"] });
      if (data.publish_requested_but_denied) {
        toast.info("Only Wesu+ staff can publish playlists. Made it private.");
      }
      if (songId) {
        addToPlaylistMutation.mutate({ data: { playlist_id: data.id, song_id: songId } });
      } else {
        setNewPlaylistName("");
      }
    },
    onError: (error) => toast.error(friendlyError(error)),
  });

  const handleLike = () => {
    if (!user) {
      const currentPath = window.location.pathname + window.location.search;
      navigate({
        to: "/auth",
        search: { redirect: currentPath, action: "like", itemId: songId, itemType: "song" },
      });
      setIsOpen(false);
      return;
    }
    toggle();
  };
  const toggleLike = handleLike;

  /** Close the picker and forget the half-typed name. */
  const closePlaylistModal = () => {
    setShowPlaylistModal(false);
    // Kept between opens before, so the next add-to-playlist opened pre-filled
    // with the previous name and auto-focused it — a stray Enter then created a
    // second playlist with that same name.
    setNewPlaylistName("");
  };

  // Escape closed the menu and the picker. On a phone the picker is a full-screen
  // modal with no other way out but the ✕, which read as "stuck".
  useEffect(() => {
    if (!showPlaylistModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closePlaylistModal();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [showPlaylistModal]);

  const handleAddToPlaylistClick = () => {
    if (!user) {
      const currentPath = window.location.pathname + window.location.search;
      // Remember the intent: after sign-in the menu auto-opens the playlist
      // picker so the flow actually completes (Google-style continue).
      //
      // Stored with a timestamp and short expiry. It used to be a bare song id
      // cleared only when a ShareMenu for that exact track mounted — so if
      // sign-in returned to a page that did not render that track (reordered
      // list, a shelf that re-queried, a windowed list not yet scrolled), the
      // key survived and popped the picker open unprompted on some later visit.
      try {
        if (songId) {
          sessionStorage.setItem(
            "pending_add_playlist",
            JSON.stringify({ songId, at: Date.now() }),
          );
        }
      } catch {
        /* ignore */
      }
      navigate({
        to: "/auth",
        search: { redirect: currentPath, action: "addPlaylist", itemId: songId, itemType: "song" },
      });
      setIsOpen(false);
      return;
    }
    setShowPlaylistModal(true);
    setIsOpen(false);
  };

  // Post-auth continuation: open the picker for the stashed song.
  useEffect(() => {
    if (!user || type !== "song" || !songId) return;
    try {
      const raw = sessionStorage.getItem("pending_add_playlist");
      if (!raw) return;
      // Clear on sight, whether or not it matches. An unmatched stale key is
      // just as much a bug as a matched one, and leaving it behind is what
      // caused the unprompted reopen.
      sessionStorage.removeItem("pending_add_playlist");
      const parsed = JSON.parse(raw) as { songId?: unknown; at?: unknown } | null;
      if (!parsed || typeof parsed.songId !== "string") return;
      if (typeof parsed.at !== "number" || Date.now() - parsed.at > PENDING_ADD_TTL_MS) return;
      if (parsed.songId === songId) setShowPlaylistModal(true);
    } catch {
      /* ignore */
    }
  }, [user, type, songId]);

  const handleAddToPlaylist = (playlistId: string) => {
    if (songId) {
      addToPlaylistMutation.mutate({ data: { playlist_id: playlistId, song_id: songId } });
    }
  };

  const handleCreatePlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlaylistName.trim()) return;
    createPlaylistMutation.mutate({
      data: { name: newPlaylistName, description: "", make_public: false },
    });
  };

  const handleAddToQueue = async () => {
    if (!songId || !songTitle) return;
    // Queue behavior: append only — never interrupt current playback.
    // Ensure every queued instance carries its cover (so duplicates all show art)
    // even when the caller didn't pass coverUrl. Fall back to the existing queue
    // entry with the same id, then try a lightweight DB fetch.
    let resolvedCover = coverUrl ?? undefined;
    let resolvedDuration: number | undefined = undefined;
    let resolvedPrice: number | undefined = undefined;
    // Try reuse from already-queued copy (fast, no network)
    if (resolvedCover === undefined) {
      const existing = usePlayer.getState().queue.find((t) => t.id === songId);
      if (existing?.coverUrl) resolvedCover = existing.coverUrl;
    }
    if (resolvedCover === undefined) {
      try {
        const { data } = await supabase
          .from("songs")
          .select("cover_url,duration,price")
          .eq("id", songId)
          .maybeSingle();
        if ((data as any)?.cover_url) resolvedCover = (data as any).cover_url;
        if ((data as any)?.duration != null) resolvedDuration = Number((data as any).duration);
        if ((data as any)?.price != null) resolvedPrice = Number((data as any).price);
      } catch {
        /* ignore — queue still works without cover */
      }
    }
    appendToQueue({
      id: songId,
      title: songTitle,
      artistName: artistName || "Unknown",
      coverUrl: resolvedCover,
      durationSeconds: resolvedDuration,
      price: resolvedPrice,
    });
    toast.success("Added to queue");
    setIsOpen(false);
  };

  const handleToggle = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!isOpen && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();

      // Align to the right of the button, but ensure it doesn't go off-screen
      const menuWidth = 208; // w-52 = 13rem = 208px
      const menuHeight = 300; // Approximate menu height
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      let leftPosition;
      // Try to align to right of button
      if (rect.right + menuWidth <= viewportWidth) {
        leftPosition = rect.right;
      } else if (rect.left >= menuWidth) {
        // Not enough space on right, align to left of button
        leftPosition = rect.left - menuWidth;
      } else {
        // Not enough space on either side, align to right edge with padding
        leftPosition = viewportWidth - menuWidth - 8;
      }

      let topPosition;
      // Try to position below button
      if (rect.bottom + menuHeight <= viewportHeight) {
        topPosition = rect.bottom + 4;
      } else if (rect.top >= menuHeight) {
        // Not enough space below, position above button
        topPosition = rect.top - menuHeight - 4;
      } else {
        // Not enough space on either side, position at bottom with padding
        topPosition = viewportHeight - menuHeight - 8;
      }

      setMenuPosition({
        top: topPosition,
        left: leftPosition,
      });
      setIsPositioned(true);
      setIsOpen(true);
    } else {
      setIsOpen(false);
      setIsPositioned(false);
    }
  };

  const handleCopyLink = async () => {
    // Use the current page's base URL to ensure we get the correct domain
    // This handles wesuplus.com correctly
    const baseUrl = window.location.origin;
    let url = baseUrl;
    let title = "";

    if (type === "song" && songId) {
      url += `/songs/${songId}`;
      title = songTitle || "Song";
    } else if (type === "album" && albumId) {
      url += `/albums/${albumId}`;
      title = albumTitle || "Album";
    } else if (type === "artist" && artistId) {
      url += `/artists/${artistId}`;
      title = artistName || "Artist";
    } else if (type === "playlist" && playlistId) {
      url += `/playlists/${playlistId}`;
      title = playlistName || "Playlist";
    }

    // Copy helper: clipboard is unavailable/denied in some WebViews —
    // never let a share attempt throw an unhandled rejection.
    const copyLink = async () => {
      if (await copyTextToClipboard(url)) {
        setCopied(true);
        toast.success("Link copied to clipboard");
        setTimeout(() => setCopied(false), 2000);
      } else {
        toast.error("Sharing isn't available on this device");
      }
    };

    // Use Web Share API if available (like Apple Music)
    if (typeof navigator.share === "function" && title) {
      try {
        await navigator.share({
          title: title,
          url: url,
        });
      } catch {
        // Share failed or was cancelled — fall back to clipboard.
        await copyLink();
      }
    } else {
      // Fallback for browsers without Web Share API
      await copyLink();
    }
    setIsOpen(false);
  };

  const handleGoToArtist = (artistId: string) => {
    navigate({ to: "/artists/$id", params: { id: artistId } });
    setIsOpen(false);
  };

  const handleGoToAlbum = () => {
    if (albumId) {
      navigate({ to: "/albums/$id", params: { id: albumId } });
      setIsOpen(false);
    }
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      // Close if click is outside both the button and the menu
      if (
        buttonRef.current &&
        !buttonRef.current.contains(target) &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          handleToggle();
        }}
        className={`text-muted-foreground hover:text-foreground transition-colors cursor-pointer ${className || ""}`}
        aria-label={icon === "share" ? "Share" : "More options"}
      >
        {icon === "share" ? <Share2 className="size-5" /> : <MoreVertical className="size-5" />}
      </button>

      {isOpen &&
        isPositioned &&
        createPortal(
          <div
            ref={menuRef}
            className="fixed w-52 bg-card rounded-lg shadow-2xl z-[99999] overflow-y-auto border border-border"
            style={{
              top: `${menuPosition.top}px`,
              left: `${menuPosition.left}px`,
              // The item list grows with collaborating artists — never let
              // the sheet extend past the viewport (unreachable items look
              // exactly like "buttons not responding").
              maxHeight: "calc(100dvh - 32px)",
            }}
          >
            {type === "song" && (
              <>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleLike();
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                >
                  <Heart className={`size-4 ${isSaved ? "fill-primary text-primary" : ""}`} />
                  {isSaved ? "Remove from Liked Songs" : "Add to Liked Songs"}
                </button>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleAddToPlaylistClick();
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                >
                  <ListMusic className="size-4" />
                  Add to playlist
                </button>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleAddToQueue();
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                >
                  <Plus className="size-4" />
                  Add to queue
                </button>

                <div className="border-t border-border" />

                {songArtists && songArtists.length > 0 && (
                  <>
                    {songArtists.map((a: any) => (
                      <button
                        key={a.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleGoToArtist(a.id);
                        }}
                        className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                      >
                        <User className="size-4" />
                        {songArtists.length > 1 ? `Go to ${a.name}` : "Go to artist"}
                      </button>
                    ))}
                    <div className="border-t border-border" />
                  </>
                )}

                {albumId && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleGoToAlbum();
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                  >
                    <Disc className="size-4" />
                    Go to album
                  </button>
                )}

                <div className="border-t border-border" />

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCopyLink();
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                >
                  <Share2 className="size-4" />
                  Share song
                </button>
              </>
            )}

            {type === "artist" && (
              <>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCopyLink();
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                >
                  <Share2 className="size-4" />
                  Share artist
                </button>
              </>
            )}

            {type === "album" && (
              <>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCopyLink();
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                >
                  <Share2 className="size-4" />
                  Share album
                </button>
              </>
            )}

            {type === "playlist" && (
              <>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCopyLink();
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                >
                  <Share2 className="size-4" />
                  Share playlist
                </button>
              </>
            )}

            <div className="border-t border-border" />

            <button
              onClick={(e) => {
                e.stopPropagation();
                // Force copy to clipboard without using Web Share API.
                // Guarded: clipboard is unavailable/denied in some WebViews.
                (async () => {
                  try {
                    let url = window.location.origin;
                    if (type === "song" && songId) url += `/songs/${songId}`;
                    else if (type === "album" && albumId) url += `/albums/${albumId}`;
                    else if (type === "artist" && artistId) url += `/artists/${artistId}`;
                    else if (type === "playlist" && playlistId) url += `/playlists/${playlistId}`;
                    if (await copyTextToClipboard(url)) {
                      setCopied(true);
                      toast.success("Link copied to clipboard");
                      setTimeout(() => setCopied(false), 2000);
                    } else {
                      toast.error("Copy isn't available on this device");
                    }
                  } finally {
                    setIsOpen(false);
                  }
                })();
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
            >
              {copied ? <Check className="size-4 text-primary" /> : <Copy className="size-4" />}
              {copied ? "Link copied" : "Copy link"}
            </button>

            <div className="border-t border-border" />

            <button
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen(false);
                if (!user) {
                  navigate({ to: "/auth" });
                  return;
                }
                setReportOpen(true);
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
            >
              <Flag className="size-4" />
              Report {type}
            </button>

            {artistId && (type === "artist" || type === "song") && (
              <button
                onClick={async (e) => {
                  e.stopPropagation();
                  setIsOpen(false);
                  if (!user) {
                    navigate({ to: "/auth" });
                    return;
                  }
                  try {
                    const result: any = await toggleBlockFn({ data: { artist_id: artistId } });
                    if (result?.unavailable) toast.error(result.message);
                    else {
                      qc.invalidateQueries({ queryKey: ["my-blocks"] });
                      toast.success(
                        result?.blocked
                          ? `${artistName ?? "Artist"} blocked — their music is hidden from you.`
                          : `${artistName ?? "Artist"} unblocked.`,
                      );
                    }
                  } catch (err: any) {
                    toast.error(err?.message ?? "Could not update the block");
                  }
                }}
                className="w-full flex items-center gap-3 px-4 py-3 text-sm text-foreground hover:bg-accent transition-colors cursor-pointer text-left"
              >
                <Ban className="size-4" />
                {blockedArtistIds.has(artistId) ? "Unblock artist" : "Block artist"}
              </button>
            )}
          </div>,
          document.body,
        )}

      {(songId || albumId || artistId || playlistId) && (
        <ReportDialog
          open={reportOpen}
          onOpenChange={setReportOpen}
          targetType={type}
          targetId={(type === "song" ? songId : type === "album" ? albumId : type === "artist" ? artistId : playlistId)!}
          targetLabel={songTitle ?? albumTitle ?? artistName ?? playlistName}
        />
      )}

      {showPlaylistModal &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/80 flex items-center justify-center z-[9999] p-4"
            onClick={() => closePlaylistModal()}
          >
            <div
              className="bg-card rounded-lg p-6 w-full max-w-md shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-semibold text-foreground text-lg">Add to playlist</h3>
                <button
                  onClick={() => closePlaylistModal()}
                  aria-label="Close"
                  className="text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                >
                  <X className="size-5" />
                </button>
              </div>

              <div className="space-y-1 mb-4 max-h-60 overflow-y-auto">
                {playlistsError && (
                  <p className="text-sm text-destructive px-4 py-2">
                    Couldn&apos;t load playlists. Please try again.
                  </p>
                )}

                {/* Loading and empty both used to render the same blank box,
                    so a new listener could not tell a slow network from having
                    no playlists — and neither explained itself. */}
                {!playlistsError && playlistsLoading && (
                  <p className="text-sm text-muted-foreground px-4 py-3">Loading your playlists…</p>
                )}

                {!playlistsError && !playlistsLoading && (playlists?.length ?? 0) === 0 && (
                  <div className="px-4 py-3">
                    <p className="text-sm text-foreground font-medium">No playlists yet</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      Create one below and this song will be added to it.
                    </p>
                  </div>
                )}

                {playlists?.map((p: any) => (
                  <button
                    key={p.id}
                    // Guarded: without it a double-tap fired two requests and
                    // toasted "Added to playlist" twice.
                    disabled={addToPlaylistMutation.isPending}
                    onClick={() => handleAddToPlaylist(p.id)}
                    className="w-full flex items-center gap-3 px-4 py-3 rounded-md hover:bg-accent transition-colors cursor-pointer text-left disabled:opacity-50 disabled:cursor-default"
                  >
                    <ListMusic className="size-4 text-muted-foreground" />
                    <span className="text-foreground">{p.name}</span>
                  </button>
                ))}
              </div>

              <div className="border-t border-border pt-4">
                <form onSubmit={handleCreatePlaylist} className="space-y-3">
                  <input
                    type="text"
                    placeholder="New playlist name"
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    className="w-full px-4 py-3 rounded-md bg-secondary border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                    autoFocus
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={createPlaylistMutation.isPending || !newPlaylistName.trim()}
                      className="flex-1 px-6 py-3 rounded-full bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed hover:scale-105 transition-transform cursor-pointer"
                    >
                      {createPlaylistMutation.isPending ? "Creating..." : "Create"}
                    </button>
                    <button
                      type="button"
                      onClick={() => closePlaylistModal()}
                      className="px-6 py-3 rounded-full bg-secondary text-secondary-foreground text-sm font-semibold hover:bg-accent transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
