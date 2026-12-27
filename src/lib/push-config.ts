/**
 * Push notification shared config + payload rules (client AND server safe).
 *
 * The VAPID PUBLIC key is public by design — browsers need it to subscribe,
 * and it is also sent to push services in the Authorization header. It is
 * committed here so subscribe works with zero env setup. The matching
 * PRIVATE key is a server secret: it lives only in the VAPID_PRIVATE_KEY
 * environment variable on the deployment (see PUSH_NOTIFICATIONS.md) and
 * must never appear in this repo.
 *
 * Rotating the keypair invalidates every existing subscription (browsers
 * bind a subscription to the applicationServerKey it was created with), so
 * only rotate deliberately, together with a re-subscribe prompt.
 */
export const VAPID_PUBLIC_KEY =
  "BJU3Rs_yOiTscuksU6BDYTLycUdIzwYBCSqIoxr9TmljRsP0a4D4dk78Wbu3FTlI3ZF4zWCN15Rq_ilhx3DU3kY";

/** Optional build-time override (e.g. a staging keypair). */
export function vapidPublicKey(): string {
  const fromEnv =
    typeof import.meta !== "undefined"
      ? (import.meta as { env?: Record<string, string | undefined> }).env
          ?.VITE_VAPID_PUBLIC_KEY
      : undefined;
  return fromEnv && fromEnv.length > 0 ? fromEnv : VAPID_PUBLIC_KEY;
}

export type PushKind = "webpush" | "fcm" | "apns";

export interface PushPayload {
  title: string;
  body: string;
  /** Same-origin path the notification opens, e.g. "/new-music". */
  url: string;
  tag?: string;
}

export const PUSH_LIMITS = {
  title: 80,
  body: 240,
  url: 300,
  // RFC 8291: a 4096-octet push body leaves at most 3993 plaintext octets.
  // Our JSON payload is far below that; the cap is enforced again in the
  // encryptor so an oversized payload fails loudly instead of at the
  // push service.
  plaintextBytes: 3993,
} as const;

/**
 * Only same-origin paths may ride in a notification. Anything else
 * (absolute URL, protocol-relative //host, backslash tricks, whitespace /
 * control characters) collapses to the home route — a push payload must
 * never become an open-redirect or phishing vector, even if a staff
 * account is compromised.
 */
export function sanitizePushUrl(raw: unknown): string {
  if (typeof raw !== "string") return "/";
  const url = raw.trim();
  if (!url.startsWith("/") || url.startsWith("//") || url.startsWith("/\\")) return "/";
  if (/[\s\\\u0000-\u001f\u007f]/.test(url)) return "/";
  return url.slice(0, PUSH_LIMITS.url);
}

/** Validate + normalise a broadcast payload. Throws with a readable reason. */
export function validatePushPayload(input: {
  title?: unknown;
  body?: unknown;
  url?: unknown;
  tag?: unknown;
}): PushPayload {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (!title) throw new Error("Notification title is required");
  if (title.length > PUSH_LIMITS.title)
    throw new Error(`Notification title must be ${PUSH_LIMITS.title} characters or fewer`);
  if (!body) throw new Error("Notification body is required");
  if (body.length > PUSH_LIMITS.body)
    throw new Error(`Notification body must be ${PUSH_LIMITS.body} characters or fewer`);
  const tag =
    typeof input.tag === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(input.tag.trim())
      ? input.tag.trim()
      : undefined;
  return { title, body, url: sanitizePushUrl(input.url), ...(tag ? { tag } : {}) };
}

/** base64url (no padding) -> bytes. Used for VAPID + subscription keys. */
export function base64UrlToBytes(value: string): Uint8Array {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
