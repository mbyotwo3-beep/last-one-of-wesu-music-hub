import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Loader2, ArrowDown } from "lucide-react";
import { pullDistance, shouldRefresh } from "@/lib/pull-to-refresh";

/** Pull-down refresh (mobile app + web): overscroll-behavior:none kills the
 *  browser's native reload, so implement it in-app — swipe down at top
 *  refetches queries + route data without reloading (playback survives). */
export function PullToRefresh() {
  const qc = useQueryClient();
  const router = useRouter();
  const [dist, setDist] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const startY = useRef<number | null>(null);

  useEffect(() => {
    const onStart = (e: TouchEvent) => {
      startY.current = window.scrollY <= 0 && !refreshing ? e.touches[0].clientY : null;
    };
    const onMove = (e: TouchEvent) => {
      if (startY.current === null) return;
      const d = pullDistance(startY.current, e.touches[0].clientY);
      if (d > 0 && window.scrollY <= 0) { e.preventDefault(); setDist(d); }
    };
    const onEnd = async () => {
      const d = dist; startY.current = null;
      if (!shouldRefresh(d)) { setDist(0); return; }
      setRefreshing(true); setDist(56);
      try { await Promise.all([qc.invalidateQueries(), router.invalidate()]); }
      finally { setRefreshing(false); setDist(0); }
    };
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
    };
  }, [dist, refreshing, qc, router]);

  if (dist === 0 && !refreshing) return null;
  return (
    <div aria-live="polite" className="lg:hidden fixed left-1/2 z-[60] -translate-x-1/2 flex items-center gap-2 rounded-full bg-background/95 border border-border px-3 py-1.5 text-xs shadow"
      style={{ top: `calc(var(--safe-area-inset-top, env(safe-area-inset-top)) + ${Math.max(8, dist - 24)}px)` }}>
      {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowDown className="h-4 w-4" style={{ transform: shouldRefresh(dist) ? "rotate(180deg)" : undefined }} />}
      {refreshing ? "Refreshing…" : shouldRefresh(dist) ? "Release to refresh" : "Pull to refresh"}
    </div>
  );
}
