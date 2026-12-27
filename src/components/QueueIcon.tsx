/**
 * Spotify-style queue glyph (CEO 27 Dec): three plain stacked lines,
 * no music note, no pill. Bottom-right of the player, like Spotify.
 */
export function QueueIcon({ className = "size-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M4 6h16" />
      <path d="M4 12h16" />
      <path d="M4 18h10" />
    </svg>
  );
}
