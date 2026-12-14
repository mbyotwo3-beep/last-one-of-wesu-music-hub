/** Pure helpers for report/block — shared by server functions, UI and tests. */

export const REPORT_TARGET_TYPES = ["song", "artist", "album", "playlist", "user"] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export const REPORT_REASONS = [
  { id: "copyright", label: "Copyright infringement" },
  { id: "explicit_content", label: "Explicit or sexual content" },
  { id: "harassment", label: "Harassment or bullying" },
  { id: "hate_speech", label: "Hate speech" },
  { id: "spam_scam", label: "Spam or scam" },
  { id: "impersonation", label: "Impersonation" },
  { id: "violence", label: "Violence or dangerous content" },
  { id: "other", label: "Something else" },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]["id"];

export const REPORT_DETAILS_MAX = 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateReport(input: {
  target_type?: unknown;
  target_id?: unknown;
  reason?: unknown;
  details?: unknown;
}): { target_type: ReportTargetType; target_id: string; reason: ReportReason; details: string | null } {
  if (!REPORT_TARGET_TYPES.includes(input.target_type as ReportTargetType)) {
    throw new Error("Choose what you are reporting");
  }
  if (typeof input.target_id !== "string" || !UUID_RE.test(input.target_id)) {
    throw new Error("That content could not be identified");
  }
  if (!REPORT_REASONS.some((r) => r.id === input.reason)) {
    throw new Error("Choose a reason for this report");
  }
  const details =
    typeof input.details === "string" && input.details.trim()
      ? input.details.trim().slice(0, REPORT_DETAILS_MAX)
      : null;
  return {
    target_type: input.target_type as ReportTargetType,
    target_id: input.target_id,
    reason: input.reason as ReportReason,
    details,
  };
}

/** True when the moderation tables are not in the live DB yet. */
export function isMissingModerationTable(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const msg = (error.message ?? "").toLowerCase();
  return (
    (msg.includes("content_reports") || msg.includes("user_blocks")) &&
    (msg.includes("does not exist") || msg.includes("could not find") || msg.includes("schema cache"))
  );
}

export const MODERATION_UNAVAILABLE_MESSAGE =
  "Reporting is being switched on — please try again shortly, or contact support.";

/** Hide rows whose artist is blocked. Rows without an artist id are kept. */
export function filterBlockedArtists<T extends { artist_id?: string | null; id?: string }>(
  rows: T[],
  blockedArtistIds: ReadonlySet<string>,
  rowIsArtist = false,
): T[] {
  if (blockedArtistIds.size === 0) return rows;
  return rows.filter((row) => {
    const artistId = rowIsArtist ? row.id : row.artist_id;
    return !artistId || !blockedArtistIds.has(artistId);
  });
}
