import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Home,
  Search,
  Library,
  User,
  Shield,
  Menu,
  X,
  LogOut,
  Play,
  Grid,
  Clock,
  Disc,
  ListMusic,
  Heart,
  Music,
  Mic2,
  Landmark,
  Plus,
  Lock,
  Smartphone,
  Bug,
} from "lucide-react";
import { DeviceDiagnostics } from "@/components/DeviceDiagnostics";
import { useAuth } from "@/hooks/use-auth";
import { useUserRoles } from "@/hooks/use-roles";
import { useIsNative } from "@/hooks/use-platform";
import type { LucideIcon } from "lucide-react";
import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { signOutEverywhere } from "@/lib/sign-out";

interface Tab {
  to: string;
  label: string;
  icon: LucideIcon;
  ariaLabel: string;
  requireAuth?: boolean;
  show: boolean;
}

/**
 * Hard cap on bottom-bar buttons (tabs + Search + Menu). Everything else
 * (Profile, Studio, Admin, playlists…) lives in the Menu sheet.
 */
export const MAX_BAR_ITEMS = 6;

/** Pure function: the fixed bottom-bar tab set. Exported for testing. */
export function computeTabs(): Tab[] {
  // Fixed for every role and auth state: Home, Browse, Library.
  // Rendered together with the Search and Menu buttons the bar always
  // shows exactly 5 items — Profile/Studio/Admin moved into the Menu.
  return [
    {
      to: "/",
      label: "Home",
      icon: Home,
      ariaLabel: "Home",
      show: true,
    },
    {
      to: "/browse",
      label: "Browse",
      icon: Grid,
      ariaLabel: "Browse music",
      show: true,
    },
    {
      to: "/library",
      label: "Library",
      icon: Library,
      ariaLabel: "My library",
      requireAuth: true,
      show: true,
    },
  ].filter((t) => t.show);
}

/**
 * Version stamp at the bottom of the Menu sheet (native: store version +
 * build code, web: "Web"). Every complaint can now arrive with the exact
 * build attached — no more guessing whether a phone runs stale code.
 */
function AppVersionFooter() {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      try {
        const w = window as unknown as {
          Capacitor?: { isNativePlatform?: () => boolean };
        };
        if (w.Capacitor?.isNativePlatform?.()) {
          const { App } = await import("@capacitor/app");
          const info = await App.getInfo();
          setLabel(`v${info.version} (build ${info.build})`);
          return;
        }
      } catch {
        /* fall through to the web label */
      }
      setLabel("Web");
    })();
  }, []);
  if (!label) return null;
  return (
    <p className="px-4 pt-2 pb-1 text-center text-[11px] text-muted-foreground">Wesu+ {label}</p>
  );
}

export function BottomTabBar() {
  const { user } = useAuth();
  const { isArtist, isAdmin, isSuperAdmin, isLabel, checked } = useUserRoles();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const searchStr = useRouterState({ select: (s) => s.location.searchStr ?? "" });
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);

  // React Query, not useState + useEffect. With raw state there was no query
  // key, so nothing could invalidate it: a playlist created from the track menu
  // never appeared here until the app was fully reloaded. The .then had no
  // error branch either, so a failed fetch left the list looking empty and the
  // sheet offered "Create a playlist…" to someone with twenty of them.
  const { data: userPlaylists } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["my-playlist-names", user?.id],
    queryFn: async () => {
      if (!user?.id) return [];
      const { data, error } = await supabase
        .from("playlists")
        .select("id, name")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(8);
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!user?.id,
    staleTime: 60_000,
  });

  const tabs = computeTabs();
  const isNative = useIsNative();

  function handleTab(tab: Tab) {
    const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (tab.requireAuth && !user && !isOffline) {
      navigate({ to: "/auth", search: { redirect: pathname + searchStr } });
    } else {
      navigate({ to: tab.to as any });
    }
  }

  const qc = useQueryClient();

  async function handleSignOut() {
    setMenuOpen(false);
    // SPA sign-out — no full reload (a reload wipes player queue +
    // in-memory upload drafts). Shared helper also clears cached
    // private data and stops playback.
    const ok = await signOutEverywhere(qc);
    if (!ok) {
      toast.error("Sign out failed — please try again");
      return;
    }
    navigate({ to: "/" });
  }

  return (
    <>
      <nav
        className="fixed bottom-0 inset-x-0 bg-background/70 backdrop-blur-xl border-t border-border/50 z-50 pb-[var(--safe-area-inset-bottom,env(safe-area-inset-bottom))]"
        aria-label="Main navigation"
      >
        <div className="flex items-stretch h-16">
          {tabs.map((tab) => {
            const isActive = pathname === tab.to || (tab.to !== "/" && pathname.startsWith(tab.to));
            const Icon = tab.icon;
            return (
              <button
                key={tab.to}
                onClick={() => handleTab(tab)}
                aria-label={tab.ariaLabel}
                aria-current={isActive ? "page" : undefined}
                className={`flex-1 flex flex-col items-center justify-center gap-1 min-h-[44px] min-w-[44px] transition-colors ${
                  isActive ? "text-primary" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="size-6" />
                <span className="text-[10px] font-medium leading-none">{tab.label}</span>
              </button>
            );
          })}
          <button
            onClick={() => setSearchOpen(!searchOpen)}
            aria-label="Search"
            className="flex-1 flex flex-col items-center justify-center gap-1 min-h-[44px] min-w-[44px] transition-colors text-muted-foreground hover:text-foreground"
          >
            <Search className="size-6" />
            <span className="text-[10px] font-medium leading-none">Search</span>
          </button>
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label="Menu"
            className="flex-1 flex flex-col items-center justify-center gap-1 min-h-[44px] min-w-[44px] transition-colors text-muted-foreground hover:text-foreground"
          >
            {menuOpen ? <X className="size-6" /> : <Menu className="size-6" />}
            <span className="text-[10px] font-medium leading-none">Menu</span>
          </button>
        </div>
      </nav>

      {/* Search Modal */}
      {searchOpen && (
        <div
          className="fixed inset-0 bg-background/95 backdrop-blur-xl z-[60] flex flex-col p-4"
          style={{
            paddingTop: "max(1rem, var(--safe-area-inset-top,env(safe-area-inset-top)))",
            paddingBottom: "max(1rem, var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))",
          }}
        >
          <div className="flex items-center gap-3 mb-4">
            <button
              onClick={() => setSearchOpen(false)}
              className="p-2 text-muted-foreground hover:text-foreground"
            >
              <X className="size-6" />
            </button>
            <form
              className="flex-1"
              onSubmit={(e) => {
                e.preventDefault();
                const q = (
                  e.currentTarget.elements.namedItem("q") as HTMLInputElement
                ).value.trim();
                if (!q) return;
                setSearchOpen(false);
                navigate({ to: "/search", search: { q, tab: "all" } });
              }}
            >
              <input
                name="q"
                type="text"
                placeholder="Search songs, artists, albums..."
                className="w-full bg-secondary/50 border border-input rounded-full pl-4 pr-4 py-3 text-lg focus:outline-none focus:border-ring text-foreground placeholder:text-muted-foreground"
                autoFocus
              />
            </form>
          </div>
          <p className="text-xs text-muted-foreground text-center">Press Enter to search</p>
        </div>
      )}

      {/* Menu Modal */}
      {menuOpen && (
        <div
          className="fixed inset-0 bg-background/95 backdrop-blur-xl z-[60] flex flex-col"
          style={{ paddingBottom: "var(--safe-area-inset-bottom,env(safe-area-inset-bottom))" }}
        >
          <div
            className="flex items-center justify-between p-4 border-b border-border"
            style={{ paddingTop: "max(1rem, var(--safe-area-inset-top,env(safe-area-inset-top)))" }}
          >
            <h2 className="text-lg font-semibold">Menu</h2>
            <button
              onClick={() => setMenuOpen(false)}
              className="p-2 text-muted-foreground hover:text-foreground"
            >
              <X className="size-6" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-2">
            {/* Anonymous users get a prominent sign-in entry — otherwise
                the menu offers no path to authentication at all. */}
            {!user && (
              <button
                onClick={() => {
                  navigate({ to: "/auth", search: { redirect: pathname + searchStr } });
                  setMenuOpen(false);
                }}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-primary text-primary-foreground text-sm font-bold hover:brightness-110 transition-all mb-2"
              >
                <User className="size-5" />
                <span>Sign In / Create Account</span>
              </button>
            )}
            {/* Wesu+ Music Section */}
            <h3 className="px-3 mb-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Wesu+ Music
            </h3>
            <button
              onClick={() => {
                navigate({ to: "/" });
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
            >
              <Play className="size-5" />
              <span className="text-sm font-medium">Listen Now</span>
            </button>
            <button
              onClick={() => {
                navigate({ to: "/browse" });
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
            >
              <Grid className="size-5" />
              <span className="text-sm font-medium">Browse</span>
            </button>

            {/* Library Section */}
            <h3 className="px-3 mb-2 mt-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Library
            </h3>
            <button
              onClick={() => {
                navigate({ to: "/recently-added" });
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
            >
              <Clock className="size-5" />
              <span className="text-sm font-medium">Recently Added</span>
            </button>
            <button
              onClick={() => {
                navigate({ to: "/artists" });
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
            >
              <Disc className="size-5" />
              <span className="text-sm font-medium">Artists</span>
            </button>
            <button
              onClick={() => {
                navigate({ to: "/albums" });
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
            >
              <Music className="size-5" />
              <span className="text-sm font-medium">Albums</span>
            </button>
            <button
              onClick={() => {
                navigate({ to: "/hot-tracks" });
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
            >
              <ListMusic className="size-5" />
              <span className="text-sm font-medium">Songs</span>
            </button>

            {/* Playlists Section */}
            <h3 className="px-3 mb-2 mt-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Playlists
            </h3>
            {/* Favorites / Liked Songs — always shown when logged in */}
            {user && (
              <button
                onClick={() => {
                  navigate({ to: "/liked-songs" });
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
              >
                <Heart className="size-5" />
                <span className="text-sm font-medium">Liked Songs</span>
              </button>
            )}
            {/* Dynamic user playlists. The create entry stays alongside them rather than
                being replaced by them: it used to vanish the moment the
                listener owned a single playlist, leaving no way to reach a
                create screen from this menu at all. */}
            {(userPlaylists ?? []).map((pl) => (
              <button
                key={pl.id}
                onClick={() => {
                  navigate({ to: "/playlists/$id", params: { id: pl.id } });
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
              >
                <ListMusic className="size-5" />
                <span className="text-sm font-medium truncate">{pl.name}</span>
              </button>
            ))}
            {user ? (
              <button
                onClick={() => {
                  navigate({ to: "/playlists" });
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
              >
                <ListMusic className="size-5" />
                <span className="text-sm font-medium">Create a playlist…</span>
              </button>
            ) : null}

            {/* Get the mobile app — hidden inside the native shell */}
            {!isNative && (
              <>
                <h3 className="px-3 mb-2 mt-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  App
                </h3>
                <button
                  onClick={() => {
                    navigate({ to: "/get-app" });
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
                >
                  <Smartphone className="size-5" />
                  <span className="text-sm font-medium">Get Mobile App</span>
                </button>
              </>
            )}

            {/* Legal Section */}
            <h3 className="px-3 mb-2 mt-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Legal
            </h3>
            <button
              onClick={() => {
                navigate({ to: "/terms" });
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
            >
              <Shield className="size-5" />
              <span className="text-sm font-medium">Terms &amp; Conditions</span>
            </button>
            <button
              onClick={() => {
                navigate({ to: "/privacy" });
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
            >
              <Lock className="size-5" />
              <span className="text-sm font-medium">Privacy Policy</span>
            </button>
            {isNative && (isAdmin || isSuperAdmin) && (
              <button
                onClick={() => {
                  setMenuOpen(false);
                  setDiagOpen(true);
                }}
                className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
              >
                <Bug className="size-5" />
                <span className="text-sm font-medium">App diagnostics</span>
              </button>
            )}

            {/* User Section */}
            {user && (
              <>
                <div className="border-t border-border my-4" />
                <div className="px-4 py-3 border-b border-border">
                  <p className="text-xs text-muted-foreground truncate">{user.email}</p>
                  <p className="text-xs font-semibold text-primary mt-0.5">
                    {isSuperAdmin
                      ? "Superadmin"
                      : isAdmin
                        ? "Admin"
                        : isArtist
                          ? "Artist"
                          : isLabel
                            ? "Label"
                            : "Listener"}
                  </p>
                </div>
                <button
                  onClick={() => {
                    navigate({ to: "/library" });
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
                >
                  <Library className="size-5" />
                  <span className="text-sm font-medium">My Library</span>
                </button>
                <button
                  onClick={() => {
                    navigate({ to: "/profile" });
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
                >
                  <User className="size-5" />
                  <span className="text-sm font-medium">Profile</span>
                </button>
                {isArtist && (
                  <button
                    onClick={() => {
                      navigate({ to: "/artist-dashboard" });
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
                  >
                    <Music className="size-5" />
                    <span className="text-sm font-medium">Artist Portal</span>
                  </button>
                )}
                {(isArtist || isAdmin || isSuperAdmin) && (
                  <button
                    onClick={() => {
                      navigate({ to: "/artist-studio" });
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
                  >
                    <Mic2 className="size-5" />
                    <span className="text-sm font-medium">Artist Studio</span>
                  </button>
                )}
                {isLabel && (
                  <button
                    onClick={() => {
                      navigate({ to: "/label-dashboard" });
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
                  >
                    <Landmark className="size-5" />
                    <span className="text-sm font-medium">Label Dashboard</span>
                  </button>
                )}
                {isAdmin && (
                  <button
                    onClick={() => {
                      navigate({ to: "/admin" });
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
                  >
                    <Shield className="size-5" />
                    <span className="text-sm font-medium">Admin</span>
                  </button>
                )}
                {isSuperAdmin && (
                  <button
                    onClick={() => {
                      navigate({ to: "/superadmin" });
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
                  >
                    <Shield className="size-5 text-primary" />
                    <span className="text-sm font-medium">Superadmin</span>
                  </button>
                )}
                <button
                  onClick={handleSignOut}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left text-destructive hover:bg-accent rounded-lg transition-colors border-t border-border"
                >
                  <LogOut className="size-5" />
                  <span className="text-sm font-medium">Sign Out</span>
                </button>
              </>
            )}
            <AppVersionFooter />
          </div>
          {/* Pinned bottom: Become an Artist (signed-in non-artists only —
              anonymous users land on a RoleGate dead end otherwise).
              `checked` too: while the roles read is in flight or has failed,
              isArtist is false for everyone and this would be offered to an
              actual artist. */}
          {checked && !isArtist && user && (
            <div className="border-t border-border p-4">
              <button
                onClick={() => {
                  navigate({ to: "/become-artist" });
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-3 px-4 py-3 text-left text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg transition-colors"
              >
                <Plus className="size-5" />
                <span className="text-sm font-medium">Become an Artist</span>
              </button>
            </div>
          )}
        </div>
      )}

      {diagOpen && <DeviceDiagnostics onClose={() => setDiagOpen(false)} />}
    </>
  );
}
