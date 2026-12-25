import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";

/**
 * Whether the signed-in listener may download / fully play a song:
 * free tracks are always fine, paid tracks need a completed single or
 * album purchase (same rule the server enforces in getDownloadAudioUrl),
 * or the caller is staff (admin / superadmin ride for QA and moderation)
 * or the song's artist owner. The staff leg was removed 2026-10-23 and
 * restored 2026-10-24 as an explicit product decision — keep both legs in
 * step with the server.
 * Used to swap Buy CTAs for Download controls after purchase.
 */
export function useSongEntitlement(
  songId: string | null | undefined,
  price: number | null | undefined,
  albumId?: string | null,
) {
  const { user } = useAuth();
  const paid = Number(price ?? 0) > 0;
  const bypassQ = useEntitlementBypass(user?.id, songId, paid);

  // ONE shared purchases query per user (was 2 REST calls per paid card:
  // ~200 calls on a signed-in home screen competing with covers/audio).
  const purchasesQ = useQuery({
    queryKey: ["user-purchases", user?.id],
    enabled: !!user && paid,
    staleTime: 60_000,
    queryFn: async () => {
      const { data } = await supabase
        .from("purchases")
        .select("song_id,album_id")
        .eq("user_id", user!.id)
        .eq("status", "completed")
        .limit(2000);
      const songs = new Set<string>(); const albums = new Set<string>();
      for (const r of (data ?? []) as { song_id: string | null; album_id: string | null }[]) {
        if (r.song_id) songs.add(r.song_id);
        if (r.album_id) albums.add(r.album_id);
      }
      return { songs, albums };
    },
  });
  const purchased = !!purchasesQ.data && ((songId ? purchasesQ.data.songs.has(songId) : false) || (albumId ? purchasesQ.data.albums.has(albumId) : false));

  return {
    owned: !paid || bypassQ.data === true || purchased,
    loading: paid && (purchasesQ.isLoading || bypassQ.isLoading),
  };
}

function useEntitlementBypass(
  userId: string | undefined,
  songId: string | null | undefined,
  paid: boolean,
) {
  return useQuery({
    queryKey: ["song-entitlement-bypass", userId, songId], // per-song artist leg; roles leg dedupes via cache below
    enabled: !!userId && !!songId && paid,
    staleTime: 60_000,
    queryFn: async () => {
      // Staff leg mirrors isStaffUser: own user_roles rows are RLS-readable,
      // so a plain select on user_id is safe client-side. Restored
      // 2026-10-24 in step with the server functions — keep both sides in
      // sync (checked by check-privileged-authorization).
      const [{ data: roles }, { data: song }] = await Promise.all([
        supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", userId!)
          .in("role", ["admin", "superadmin"]),
        supabase.from("songs").select("artist_id").eq("id", songId!).maybeSingle(),
      ]);
      if ((roles?.length ?? 0) > 0) return true;
      // Owner-artist leg mirrors the server (artist row owned by caller).
      const artistId = (song as { artist_id?: string | null } | null)?.artist_id;
      if (!artistId) return false;
      const { data: artist } = await supabase
        .from("artists")
        .select("id")
        .eq("user_id", userId!)
        .maybeSingle();
      return !!artist && (artist as { id: string }).id === artistId;
    },
  });
}
