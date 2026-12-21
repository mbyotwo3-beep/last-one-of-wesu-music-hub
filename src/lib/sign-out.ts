import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { usePlayer } from "@/stores/player";
import { purgeUserMediaCache, resetMediaPrefetchGuard } from "@/lib/media-cache";

/**
 * Single shared sign-out path. Previously Navbar / BottomTabBar / profile
 * each had their own copy with different gaps: stale private React-Query
 * data surviving sign-out, playback continuing after logout, a leftover
 * post-auth redirect firing for the next account, and a failed signOut()
 * still navigating to "/" as if it succeeded.
 */
export async function signOutEverywhere(qc?: QueryClient | null): Promise<boolean> {
  // Capture who is leaving BEFORE sign-out: their retained bought songs
  // must not survive into the next account on a shared device.
  let departingUserId: string | null = null;
  try {
    const { data } = await supabase.auth.getSession();
    departingUserId = data.session?.user?.id ?? null;
  } catch {
    /* purge is best-effort; sign-out must not block on it */
  }
  try {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
  } catch (err) {
    console.error("[sign-out] signOut failed:", err);
    return false;
  }
  try {
    purgeUserMediaCache(departingUserId);
    resetMediaPrefetchGuard();
  } catch {
    /* ignore */
  }
  try {
    usePlayer.getState().exitSong();
  } catch {
    /* ignore */
  }
  try {
    qc?.clear();
  } catch {
    /* ignore */
  }
  try {
    sessionStorage.removeItem("post_auth_redirect");
    sessionStorage.removeItem("pending_invite");
    // Pending intents belong to the signed-out account — never replay them
    // as the next user on a shared device.
    sessionStorage.removeItem("pending_post_auth_action");
    sessionStorage.removeItem("pending_add_playlist");
  } catch {
    /* ignore */
  }
  return true;
}
