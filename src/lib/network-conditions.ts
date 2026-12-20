/**
 * Slow-network / data-saver decisions, in one pure place.
 *
 * Wesu+ listeners are often on metered mobile data. The browser tells us
 * (Network Information API, Chromium/Android WebView) when the user asked
 * for data saving or is on a 2G-class link; Safari/iOS does not expose it,
 * in which case every decision falls back to today's behaviour.
 *
 * Rules:
 *  - saveData OR effectiveType slow-2g/2g  -> "constrained"
 *  - constrained: no eager image fetches (lazy still loads on approach),
 *    no hero auto-rotation (each rotation can pull a new banner).
 *  - Nothing here blocks a user-initiated action: playback, downloads and
 *    purchases are never gated on connection guesses.
 */

export interface ConnectionLike {
  saveData?: boolean;
  effectiveType?: string;
}

export function isConstrainedConnection(conn: ConnectionLike | null | undefined): boolean {
  if (!conn) return false;
  if (conn.saveData === true) return true;
  const type = (conn.effectiveType ?? "").toLowerCase();
  return type === "slow-2g" || type === "2g";
}

/** Read the live connection, if the platform exposes one. */
export function currentConnection(): ConnectionLike | null {
  if (typeof navigator === "undefined") return null;
  const conn = (navigator as Navigator & { connection?: ConnectionLike }).connection;
  return conn ?? null;
}

export function isDataSaverActive(): boolean {
  return isConstrainedConnection(currentConnection());
}

/**
 * Effective loading for an image: an explicit "eager" (hero/LCP) is
 * downgraded to lazy only on a constrained link, where the banner bytes
 * cost more than the paint delay. Lazy stays lazy.
 */
export function effectiveImageLoading(
  requested: "eager" | "lazy",
  conn: ConnectionLike | null | undefined,
): "eager" | "lazy" {
  if (requested === "eager" && isConstrainedConnection(conn)) return "lazy";
  return requested;
}

/** Hero auto-rotation is decorative motion + extra bytes: off when either
 *  the user prefers reduced motion or the link is constrained. */
export function shouldAutoRotateHero(input: {
  slideCount: number;
  paused: boolean;
  prefersReducedMotion: boolean;
  connection: ConnectionLike | null | undefined;
}): boolean {
  if (input.slideCount < 2 || input.paused) return false;
  if (input.prefersReducedMotion) return false;
  if (isConstrainedConnection(input.connection)) return false;
  return true;
}
