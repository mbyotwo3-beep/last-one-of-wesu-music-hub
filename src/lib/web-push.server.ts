/**
 * Web Push sender: RFC 8291 message encryption (aes128gcm) + RFC 8292
 * VAPID identification, implemented on WebCrypto only.
 *
 * Why hand-rolled instead of the `web-push` npm package: that package is
 * built on node:http/https and node:crypto, which ties the sender to a
 * Node runtime. This module runs anywhere `fetch` + `crypto.subtle` exist
 * (Vercel Node or Edge, Cloudflare), adds zero dependencies, and is pinned
 * byte-for-byte against the RFC 8291 section 5 worked example in
 * src/lib/__tests__/pushNotifications.test.ts — the vector, not a
 * round-trip against itself, is the proof.
 *
 * SERVER ONLY (.server.ts): the VAPID private key is read from
 * process.env.VAPID_PRIVATE_KEY inside the handler path, never at module
 * scope (env binds per-request on some runtimes) and never shipped to the
 * browser.
 */
import {
  PUSH_LIMITS,
  base64UrlToBytes,
  bytesToBase64Url,
  type PushPayload,
} from "./push-config";

const encoder = new TextEncoder();

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, data as BufferSource));
}

/** HKDF-Expand (RFC 5869) with SHA-256; our outputs are <= 32 bytes. */
async function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const out = await hmacSha256(prk, concat(info, new Uint8Array([1])));
  return out.slice(0, length);
}

async function importP256Public(rawPoint: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    rawPoint as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
}

async function importP256PrivateScalar(
  scalar: Uint8Array,
  publicPoint: Uint8Array,
  usages: KeyUsage[],
  algorithm: "ECDH" | "ECDSA",
): Promise<CryptoKey> {
  if (scalar.length !== 32) throw new Error("P-256 private key must be a 32-byte scalar");
  if (publicPoint.length !== 65 || publicPoint[0] !== 0x04)
    throw new Error("P-256 public key must be a 65-byte uncompressed point");
  return crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: bytesToBase64Url(publicPoint.slice(1, 33)),
      y: bytesToBase64Url(publicPoint.slice(33, 65)),
      d: bytesToBase64Url(scalar),
    },
    { name: algorithm, namedCurve: "P-256" },
    false,
    usages,
  );
}

export interface WebPushSubscriptionKeys {
  endpoint: string;
  p256dh: string; // base64url 65-byte uncompressed point
  auth: string; // base64url 16-byte auth secret
}

/**
 * Encrypt one push payload for one subscription (RFC 8291 + RFC 8188
 * aes128gcm single record). `ephemeral`/`salt` are injectable ONLY so the
 * test can reproduce the RFC's worked example byte-for-byte; production
 * callers must leave them unset (fresh keypair + random salt per message).
 */
export async function encryptWebPushPayload(
  plaintext: Uint8Array,
  subscription: Pick<WebPushSubscriptionKeys, "p256dh" | "auth">,
  injected?: { ephemeralPrivateScalar: Uint8Array; ephemeralPublicPoint: Uint8Array; salt: Uint8Array },
): Promise<Uint8Array> {
  if (plaintext.length > PUSH_LIMITS.plaintextBytes)
    throw new Error(
      `Push payload is ${plaintext.length} bytes; RFC 8291 allows at most ${PUSH_LIMITS.plaintextBytes}`,
    );
  const uaPublic = base64UrlToBytes(subscription.p256dh);
  const authSecret = base64UrlToBytes(subscription.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04)
    throw new Error("Subscription p256dh is not a 65-byte uncompressed P-256 point");
  if (authSecret.length !== 16) throw new Error("Subscription auth secret must be 16 bytes");

  let asPrivate: CryptoKey;
  let asPublic: Uint8Array;
  if (injected) {
    asPublic = injected.ephemeralPublicPoint;
    asPrivate = await importP256PrivateScalar(
      injected.ephemeralPrivateScalar,
      asPublic,
      ["deriveBits"],
      "ECDH",
    );
  } else {
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ]);
    asPrivate = pair.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  }
  const salt = injected?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  if (salt.length !== 16) throw new Error("Push salt must be 16 bytes");

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: await importP256Public(uaPublic) },
      asPrivate,
      256,
    ),
  );

  // RFC 8291 section 3.3 key derivation.
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concat(encoder.encode("WebPush: info"), new Uint8Array([0]), uaPublic, asPublic);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);
  // RFC 8188 section 2.3: CEK + nonce from the salt.
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpand(
    prk,
    concat(encoder.encode("Content-Encoding: aes128gcm"), new Uint8Array([0])),
    16,
  );
  const nonce = await hkdfExpand(
    prk,
    concat(encoder.encode("Content-Encoding: nonce"), new Uint8Array([0])),
    12,
  );

  const aesKey = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, [
    "encrypt",
  ]);
  // Single record: plaintext || 0x02 delimiter (last-record marker).
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce as BufferSource, tagLength: 128 },
      aesKey,
      concat(plaintext, new Uint8Array([2])) as BufferSource,
    ),
  );

  // RFC 8188 header: salt(16) || rs(4, BE) || idlen(1) || keyid(65).
  const header = new Uint8Array(86);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, ciphertext);
}

export interface VapidKeys {
  publicKey: string; // base64url 65-byte point
  privateKey: string; // base64url 32-byte scalar
  subject: string; // mailto: or https: contact (RFC 8292)
}

/**
 * Read VAPID config from the server environment. Returns null when the
 * private key is not configured yet — the sender then reports itself
 * gated instead of failing obscurely at the push service. The public key
 * may be overridden by env but normally matches the committed constant
 * browsers subscribed with; a mismatch is a hard error, because sending
 * with a different keypair than subscribers used can never deliver.
 */
export function vapidKeysFromEnv(committedPublicKey: string): VapidKeys | null {
  const envObj = ((globalThis as { __env__?: Record<string, string | undefined> }).__env__ ??
    {}) as Record<string, string | undefined>;
  const privateKey = process.env.VAPID_PRIVATE_KEY || envObj.VAPID_PRIVATE_KEY;
  if (!privateKey) return null;
  const publicKey = process.env.VAPID_PUBLIC_KEY || envObj.VAPID_PUBLIC_KEY || committedPublicKey;
  if (publicKey !== committedPublicKey)
    throw new Error(
      "VAPID_PUBLIC_KEY env does not match the public key committed in src/lib/push-config.ts — " +
        "existing subscriptions are bound to the committed key. Fix the env or rotate deliberately.",
    );
  const subject =
    process.env.VAPID_SUBJECT || envObj.VAPID_SUBJECT || "mailto:info@wesuplus.com";
  return { publicKey, privateKey, subject };
}

/** RFC 8292 VAPID Authorization header value for one push-service origin. */
export async function vapidAuthorizationHeader(
  endpoint: string,
  keys: VapidKeys,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = bytesToBase64Url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToBase64Url(
    encoder.encode(
      JSON.stringify({ aud, exp: nowSeconds + 12 * 60 * 60, sub: keys.subject }),
    ),
  );
  const signingInput = `${header}.${claims}`;
  const privateKey = await importP256PrivateScalar(
    base64UrlToBytes(keys.privateKey),
    base64UrlToBytes(keys.publicKey),
    ["sign"],
    "ECDSA",
  );
  // WebCrypto ECDSA already returns the raw r||s JWS signature form.
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      encoder.encode(signingInput) as BufferSource,
    ),
  );
  return `vapid t=${signingInput}.${bytesToBase64Url(signature)}, k=${keys.publicKey}`;
}

export type WebPushSendResult =
  | { status: "sent"; httpStatus: number }
  | { status: "gone"; httpStatus: number } // 404/410: prune the subscription
  | { status: "failed"; httpStatus: number | null; error: string };

/** Deliver one payload to one web-push subscription. Never throws. */
export async function sendWebPush(
  subscription: WebPushSubscriptionKeys,
  payload: PushPayload,
  keys: VapidKeys,
  fetchImpl: typeof fetch = fetch,
): Promise<WebPushSendResult> {
  try {
    const body = await encryptWebPushPayload(
      encoder.encode(JSON.stringify(payload)),
      subscription,
    );
    const res = await fetchImpl(subscription.endpoint, {
      method: "POST",
      headers: {
        Authorization: await vapidAuthorizationHeader(subscription.endpoint, keys),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: "normal",
      },
      body: body as BodyInit,
    });
    if (res.status === 404 || res.status === 410) return { status: "gone", httpStatus: res.status };
    if (res.status >= 200 && res.status < 300) return { status: "sent", httpStatus: res.status };
    return {
      status: "failed",
      httpStatus: res.status,
      error: `Push service answered ${res.status}`,
    };
  } catch (err) {
    return {
      status: "failed",
      httpStatus: null,
      error: err instanceof Error ? err.message : "Push delivery failed",
    };
  }
}
