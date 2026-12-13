/**
 * Server-only Lenco payments client.
 *
 * Docs: https://docs.lenco.co
 * Base URL:  https://api.lenco.co/access/v2
 *
 * Auth: Bearer <LENCO_SECRET_KEY>
 *
 * Only the two flows we currently use:
 *  - POST /collections/mobile-money   (mtn | airtel | zamtel)
 *  - POST /collections/card           (returns a hosted-checkout URL)
 *
 * Webhook verification (see /api/public/lenco-webhook):
 *   header "x-lenco-signature" = hex HMAC-SHA512(raw_body, SHA256(API token))
 */
import { createHash, createHmac, timingSafeEqual } from "crypto";

const DEFAULT_BASE = "https://api.lenco.co/access/v2";

function apiBase(): string {
  return (process.env.LENCO_API_URL || DEFAULT_BASE).replace(/\/+$/, "");
}

function secretKey(): string {
  const k = process.env.LENCO_SECRET_KEY?.trim();
  if (!k) throw new Error("LENCO_SECRET_KEY is not configured");
  return k;
}

interface LencoResponse<T> {
  status: boolean;
  message?: string;
  errorCode?: string;
  data?: T;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: LencoResponse<T>;
  try {
    json = JSON.parse(text) as LencoResponse<T>;
  } catch {
    throw new Error(`Lenco returned non-JSON (${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok || json.status === false) {
    const detail = (json as any).errors ? ` (${JSON.stringify((json as any).errors)})` : "";
    console.error(`[Lenco] ${path} ${res.status}: ${text.slice(0, 500)}`);
    const code = json.errorCode ? ` [code ${json.errorCode}]` : "";
    throw new Error(`Lenco ${path} failed: ${json.message ?? res.statusText}${code}${detail}`);
  }
  if (!json.data) throw new Error(`Lenco ${path} returned no data`);
  return json.data;
}

async function get<T>(path: string): Promise<T | null> {
  const res = await fetch(`${apiBase()}${path}`, {
    headers: { Authorization: `Bearer ${secretKey()}` },
  });
  const text = await res.text();
  if (!res.ok) return null;
  try {
    const json = JSON.parse(text) as LencoResponse<T>;
    return json.data ?? null;
  } catch {
    return null;
  }
}

export interface LencoCollectionStatus {
  id?: string;
  reference?: string;
  status: string;
  amount?: number;
  reasonForFailure?: string | null;
}

/**
 * Look up the current state of a collection, by our reference first and then
 * by Lenco's own collection id. Used to settle transactions when the webhook
 * has not (yet) been delivered.
 */
export async function getCollectionStatus(
  reference: string,
  providerId?: string | null,
): Promise<LencoCollectionStatus | null> {
  const byRef = await get<LencoCollectionStatus>(
    `/collections/status/${encodeURIComponent(reference)}`,
  );
  if (byRef?.status) return byRef;
  if (providerId) {
    const byId = await get<LencoCollectionStatus>(`/collections/${encodeURIComponent(providerId)}`);
    if (byId?.status) return byId;
  }
  return null;
}

// ---------- Mobile money ----------

export interface LencoMobileMoneyInput {
  amount: number; // major unit (ZMW)
  reference: string; // your transaction id
  operator: "mtn" | "airtel" | "zamtel";
  phone: string; // in international format, e.g. 260971234567
  narration?: string;
}

export interface LencoMobileMoneyResult {
  id: string;
  reference: string;
  status: "pending" | "successful" | "failed" | string;
  amount: number;
  fee?: number;
}

/**
 * Convert legacy payment-method values to Lenco's current Zambia operator
 * values. Existing database seeds used names such as `mtn-zambia`, while the
 * collection API accepts only `mtn`, `airtel`, or `zamtel`.
 */
export function normalizeLencoOperator(operator: string): "mtn" | "airtel" | "zamtel" {
  const value = operator
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-");
  if (value === "mtn" || value === "mtn-zambia" || value === "mtn-zm") return "mtn";
  if (value === "airtel" || value === "airtel-zambia" || value === "airtel-zm") {
    return "airtel";
  }
  if (value === "zamtel" || value === "zamtel-zambia" || value === "zamtel-zm") {
    return "zamtel";
  }
  throw new Error(`Unsupported Lenco mobile-money operator: ${operator}`);
}

export async function initiateMobileMoney(
  input: LencoMobileMoneyInput,
): Promise<LencoMobileMoneyResult> {
  // Lenco v2 collection fields: `phone`, `operator` short code, `country` optional.
  // Ref: https://lenco-api.readme.io/v2.0/reference/initiate-collection-from-mobile-money
  return post<LencoMobileMoneyResult>("/collections/mobile-money", {
    amount: input.amount,
    reference: input.reference,
    country: "zm",
    operator: input.operator,
    bearer: "merchant",
    phone: normalizeZmPhone(input.phone),
  });
}

// ---------- Card / hosted checkout ----------

export interface LencoCardInput {
  amount: number;
  reference: string;
  email: string;
  redirectUrl: string;
  narration?: string;
}

export interface LencoCardResult {
  id: string;
  reference: string;
  checkoutUrl: string;
  status: string;
}

export async function initiateCardCheckout(input: LencoCardInput): Promise<LencoCardResult> {
  const raw = await post<any>("/collections/card", {
    amount: input.amount,
    reference: input.reference,
    country: "zm",
    currency: "ZMW",
    bearer: "merchant",
    email: input.email,
    redirectUrl: input.redirectUrl,
    narration: input.narration ?? "Wesu+ purchase",
  });
  // Lenco returns the hosted URL under one of these keys depending on API version
  const checkoutUrl: string | undefined =
    raw.checkoutUrl ?? raw.redirectUrl ?? raw.paymentUrl ?? raw.url;
  if (!checkoutUrl) {
    throw new Error("Lenco card checkout did not return a checkout URL");
  }
  return {
    id: raw.id,
    reference: raw.reference ?? input.reference,
    checkoutUrl,
    status: raw.status ?? "pending",
  };
}

// ---------- Webhook signature ----------

/**
 * Constant-time verify a Lenco webhook signature using Lenco's v2 signing
 * scheme: HMAC-SHA512 of the raw payload, keyed by SHA256(API token).
 */
export function verifyWebhookSignature(rawBody: string, signature: string | null): boolean {
  if (!signature) return false;
  const apiToken = process.env.LENCO_SECRET_KEY?.trim();
  if (!apiToken) {
    console.error("[Lenco webhook] LENCO_SECRET_KEY not configured");
    return false;
  }
  const webhookHashKey = createHash("sha256").update(apiToken).digest("hex");
  const candidates = [
    // Official Lenco v2 scheme: HMAC-SHA512(raw body, SHA256(API token)).
    createHmac("sha512", webhookHashKey).update(rawBody).digest("hex"),
  ];

  // Keep compatibility with the separate signature key supplied by older
  // Lenco integrations. Lenco's current API documentation uses the API token
  // above, but accepting the configured key allows existing webhooks to keep
  // working while the dashboard configuration is migrated.
  const configuredWebhookSecret = process.env.LENCO_WEBHOOK_SECRET?.trim();
  if (configuredWebhookSecret) {
    candidates.push(
      createHmac("sha512", configuredWebhookSecret).update(rawBody).digest("hex"),
      createHmac("sha256", configuredWebhookSecret).update(rawBody).digest("hex"),
    );
  }

  const sig = Buffer.from(signature.trim().toLowerCase(), "utf8");
  return candidates.some((expected) => {
    const exp = Buffer.from(expected, "utf8");
    if (sig.length !== exp.length) return false;
    try {
      return timingSafeEqual(sig, exp);
    } catch {
      return false;
    }
  });
}


// ---------- Shared webhook routing (one Lenco webhook place) ----------

/**
 * CEO order 2026-12-13: there is ONE Lenco webhook place — wesuplus.com.
 * Ticket collections (own Lenco account/dashboard; money never mixes) still
 * deliver their events there, signed with the TICKETS account token. The
 * receiving app therefore routes by payment_transactions.item_type BEFORE
 * signature verification and forwards foreign events untouched (raw body +
 * original x-lenco-signature); the owning app verifies with its own key and
 * settles idempotently. Nothing ever settles on an unverified event.
 * The forward header is loop protection: an already-forwarded event is
 * never forwarded again.
 */
export const WEBHOOK_FORWARD_HEADER = "x-wesu-webhook-forward";

const WEBHOOK_TARGET_HOSTS = new Set([
  "wesuplus.com",
  "www.wesuplus.com",
  "tickets.wesuplus.com",
]);

export async function forwardLencoWebhook(input: {
  rawBody: string;
  signature: string | null;
  target: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; status: number }> {
  let url: URL;
  try {
    url = new URL(input.target);
  } catch {
    console.error("[Lenco webhook] forward target is not a valid URL");
    return { ok: false, status: 0 };
  }
  if (url.protocol !== "https:" || !WEBHOOK_TARGET_HOSTS.has(url.hostname)) {
    console.error("[Lenco webhook] refusing forward to non-Wesu target:", url.hostname);
    return { ok: false, status: 0 };
  }
  try {
    const res = await (input.fetchImpl ?? fetch)(url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(input.signature ? { "x-lenco-signature": input.signature } : {}),
        [WEBHOOK_FORWARD_HEADER]: "1",
      },
      body: input.rawBody,
      signal: AbortSignal.timeout(10_000),
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    console.error("[Lenco webhook] forward failed:", err);
    return { ok: false, status: 0 };
  }
}

// ---------- Utilities ----------

/**
 * Normalize +260 / 0XX / XX numbers to 260XXXXXXXXX (12 digits).
 * Throws on anything else — the client validates first, this is the
 * server backstop so junk never burns a provider STK attempt.
 */
export function normalizeZmPhone(input: string): string {
  const digits = input.replace(/[^\d]/g, "");
  const normalized = digits.startsWith("260")
    ? digits
    : digits.startsWith("0")
      ? `260${digits.slice(1)}`
      : digits.length === 9
        ? `260${digits}`
        : digits;
  if (!/^260[579]\d{8}$/.test(normalized)) {
    throw new Error("Enter a valid 10-digit Zambian mobile number");
  }
  return normalized;
}
