import { Loader2 } from "lucide-react";

/** Instant, visible feedback that a tapped song is loading (slow-network safe:
 * pure CSS spinner, no extra downloads; respects reduced-motion via Tailwind). */
export function TrackLoading({ label = false, className = "size-4" }: { label?: boolean; className?: string }) {
  return (
    <span role="status" aria-live="polite" className="inline-flex items-center gap-1.5 text-primary">
      <Loader2 className={`${className} animate-spin motion-reduce:animate-none`} aria-hidden="true" />
      {label ? <span className="text-xs font-medium">Loading…</span> : <span className="sr-only">Loading…</span>}
    </span>
  );
}
