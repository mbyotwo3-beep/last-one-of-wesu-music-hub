/**
 * Push notifications, proven against the specification — not against
 * itself. The encryption test reproduces RFC 8291 section 5's worked
 * example byte-for-byte with the RFC's own keys and salt; a round-trip
 * test would stay green even if both sides shared the same misreading
 * of the spec. SW/migration checks parse the real shipped files, the
 * same approach as offlineShell.test.ts.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  VAPID_PUBLIC_KEY,
  base64UrlToBytes,
  bytesToBase64Url,
  sanitizePushUrl,
  validatePushPayload,
} from "../push-config";
import {
  encryptWebPushPayload,
  sendWebPush,
  vapidAuthorizationHeader,
  vapidKeysFromEnv,
} from "../web-push.server";
import { getPushState } from "../push-client";

// RFC 8291 section 5 / Appendix A worked example (public test data from
// the RFC text — never use these keys for real messages).
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPublic:
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  expectedBody:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
    "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
    "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

describe("RFC 8291 message encryption", () => {
  it("reproduces the RFC 8291 section 5 example byte-for-byte", async () => {
    const body = await encryptWebPushPayload(
      new TextEncoder().encode(RFC.plaintext),
      { p256dh: RFC.uaPublic, auth: RFC.authSecret },
      {
        ephemeralPrivateScalar: base64UrlToBytes(RFC.asPrivate),
        ephemeralPublicPoint: base64UrlToBytes(RFC.asPublic),
        salt: base64UrlToBytes(RFC.salt),
      },
    );
    expect(body.length).toBe(144); // 86 header + 41 plaintext + 1 delimiter + 16 tag
    expect(bytesToBase64Url(body)).toBe(RFC.expectedBody);
  });

  it("refuses plaintext beyond the RFC 8291 limit", async () => {
    await expect(
      encryptWebPushPayload(new Uint8Array(3994), {
        p256dh: RFC.uaPublic,
        auth: RFC.authSecret,
      }),
    ).rejects.toThrow(/3993/);
  });

  it("refuses malformed subscription keys", async () => {
    await expect(
      encryptWebPushPayload(new TextEncoder().encode("hi"), {
        p256dh: "AAAA",
        auth: RFC.authSecret,
      }),
    ).rejects.toThrow(/p256dh/);
    await expect(
      encryptWebPushPayload(new TextEncoder().encode("hi"), {
        p256dh: RFC.uaPublic,
        auth: "AAAA",
      }),
    ).rejects.toThrow(/auth/);
  });
});

async function freshVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const publicPoint = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return {
    keys: {
      publicKey: bytesToBase64Url(publicPoint),
      privateKey: jwk.d!,
      subject: "mailto:test@example.com",
    },
    verifyKey: pair.publicKey,
  };
}

describe("RFC 8292 VAPID identification", () => {
  it("committed public key is a 65-byte uncompressed P-256 point", () => {
    const bytes = base64UrlToBytes(VAPID_PUBLIC_KEY);
    expect(bytes.length).toBe(65);
    expect(bytes[0]).toBe(0x04);
  });

  it("produces a verifiable ES256 JWT scoped to the push origin", async () => {
    const { keys, verifyKey } = await freshVapidKeys();
    const header = await vapidAuthorizationHeader(
      "https://fcm.googleapis.com/fcm/send/abc123",
      keys,
      1_700_000_000,
    );
    const m = header.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/);
    expect(m).not.toBeNull();
    const [, h, claimsB64, sigB64, k] = m!;
    expect(k).toBe(keys.publicKey);
    expect(JSON.parse(new TextDecoder().decode(base64UrlToBytes(h)))).toEqual({
      typ: "JWT",
      alg: "ES256",
    });
    const claims = JSON.parse(new TextDecoder().decode(base64UrlToBytes(claimsB64)));
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    expect(claims.sub).toBe("mailto:test@example.com");
    expect(claims.exp).toBe(1_700_000_000 + 12 * 60 * 60);
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      verifyKey,
      base64UrlToBytes(sigB64) as BufferSource,
      new TextEncoder().encode(`${h}.${claimsB64}`) as BufferSource,
    );
    expect(ok).toBe(true);
  });

  it("is gated (null) without VAPID_PRIVATE_KEY and rejects a mismatched public key", () => {
    const prevPriv = process.env.VAPID_PRIVATE_KEY;
    const prevPub = process.env.VAPID_PUBLIC_KEY;
    try {
      delete process.env.VAPID_PRIVATE_KEY;
      delete process.env.VAPID_PUBLIC_KEY;
      expect(vapidKeysFromEnv(VAPID_PUBLIC_KEY)).toBeNull();
      process.env.VAPID_PRIVATE_KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
      expect(vapidKeysFromEnv(VAPID_PUBLIC_KEY)?.publicKey).toBe(VAPID_PUBLIC_KEY);
      process.env.VAPID_PUBLIC_KEY = RFC.uaPublic;
      expect(() => vapidKeysFromEnv(VAPID_PUBLIC_KEY)).toThrow(/does not match/);
    } finally {
      if (prevPriv === undefined) delete process.env.VAPID_PRIVATE_KEY;
      else process.env.VAPID_PRIVATE_KEY = prevPriv;
      if (prevPub === undefined) delete process.env.VAPID_PUBLIC_KEY;
      else process.env.VAPID_PUBLIC_KEY = prevPub;
    }
  });
});

describe("sendWebPush delivery outcomes", () => {
  const sub = {
    endpoint: "https://push.example.net/push/xyz",
    p256dh: RFC.uaPublic,
    auth: RFC.authSecret,
  };
  const payload = { title: "New drop", body: "Fresh music", url: "/new-music" };

  it("posts aes128gcm with VAPID auth and reports sent", async () => {
    const { keys } = await freshVapidKeys();
    let seen: { url: string; init: RequestInit } | null = null;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(null, { status: 201 });
    }) as typeof fetch;
    const result = await sendWebPush(sub, payload, keys, fakeFetch);
    expect(result).toEqual({ status: "sent", httpStatus: 201 });
    const headers = seen!.init.headers as Record<string, string>;
    expect(headers["Content-Encoding"]).toBe("aes128gcm");
    expect(headers.Authorization).toMatch(/^vapid t=/);
    expect(headers.TTL).toBe("86400");
    // 86-byte header + JSON + delimiter + tag.
    expect((seen!.init.body as Uint8Array).length).toBeGreaterThan(86 + 16);
  });

  it("reports 404/410 as gone (prune) and other failures as failed", async () => {
    const { keys } = await freshVapidKeys();
    const gone = (async () => new Response(null, { status: 410 })) as typeof fetch;
    expect((await sendWebPush(sub, payload, keys, gone)).status).toBe("gone");
    const boom = (async () => new Response(null, { status: 500 })) as typeof fetch;
    expect((await sendWebPush(sub, payload, keys, boom)).status).toBe("failed");
    const offline = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    const r = await sendWebPush(sub, payload, keys, offline);
    expect(r.status).toBe("failed");
  });
});

describe("payload rules", () => {
  it("only same-origin paths survive sanitisation", () => {
    expect(sanitizePushUrl("/new-music")).toBe("/new-music");
    expect(sanitizePushUrl("/songs/abc?x=1")).toBe("/songs/abc?x=1");
    expect(sanitizePushUrl("https://evil.example/phish")).toBe("/");
    expect(sanitizePushUrl("//evil.example")).toBe("/");
    expect(sanitizePushUrl("/\\evil.example")).toBe("/");
    expect(sanitizePushUrl("javascript:alert(1)")).toBe("/");
    expect(sanitizePushUrl(undefined)).toBe("/");
    expect(sanitizePushUrl("/ok path")).toBe("/");
  });

  it("validates title/body presence and length", () => {
    expect(validatePushPayload({ title: " Hi ", body: " There ", url: "/browse" })).toEqual({
      title: "Hi",
      body: "There",
      url: "/browse",
    });
    expect(() => validatePushPayload({ title: "", body: "x" })).toThrow(/title/);
    expect(() => validatePushPayload({ title: "x".repeat(81), body: "x" })).toThrow(/80/);
    expect(() => validatePushPayload({ title: "x", body: "x".repeat(241) })).toThrow(/240/);
    expect(validatePushPayload({ title: "x", body: "y", tag: "bad tag!" }).tag).toBeUndefined();
  });

  it("base64url helpers round-trip", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(base64UrlToBytes(bytesToBase64Url(bytes))).toEqual(bytes);
  });
});

describe("client state without a browser", () => {
  it("reports unsupported instead of throwing", async () => {
    const state = await getPushState();
    expect(state.channel).toBe("none");
    expect(state.subscribed).toBe(false);
  });
});

describe("shipped service worker push handlers", () => {
  const sw = readFileSync("public/sw.js", "utf8");
  it("handles push, notificationclick and subscription rotation", () => {
    expect(sw).toContain('self.addEventListener("push"');
    expect(sw).toContain('self.addEventListener("notificationclick"');
    expect(sw).toContain('self.addEventListener("pushsubscriptionchange"');
    expect(sw).toContain("showNotification");
    // Click targets are restricted to same-origin paths in the worker too.
    expect(sw).toContain("pushTargetPath");
  });
});

describe("push_subscriptions migration", () => {
  const sql = readFileSync(
    "supabase/migrations/20261227190000_push_subscriptions.sql",
    "utf8",
  );
  it("enables RLS with own-row policies and explicit grants, no anon", () => {
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("grant select, insert, update, delete on public.push_subscriptions to authenticated");
    expect(sql).toContain("grant select, insert, update, delete on public.push_subscriptions to service_role");
    expect(sql).toContain("revoke all on public.push_subscriptions from anon");
    expect(sql).not.toMatch(/grant[^;]*\bto anon\b/);
    expect(sql).not.toMatch(/using \(true\)/i);
    for (const cmd of ["select", "insert", "update", "delete"]) {
      expect(sql).toContain(`for ${cmd}`);
    }
    expect(sql).toContain("user_id = auth.uid()");
    expect(sql).toContain("on delete cascade");
  });
});

describe("native wiring is committed", () => {
  it("plugin is a dependency and in the Android Gradle wiring", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.dependencies["@capacitor/push-notifications"]).toBeTruthy();
    expect(readFileSync("android/capacitor.settings.gradle", "utf8")).toContain(
      "capacitor-push-notifications",
    );
    expect(readFileSync("android/app/capacitor.build.gradle", "utf8")).toContain(
      "project(':capacitor-push-notifications')",
    );
    expect(readFileSync("capacitor.config.ts", "utf8")).toContain("PushNotifications");
  });
});
