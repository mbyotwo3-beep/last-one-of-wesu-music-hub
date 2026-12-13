import { describe, expect, it } from "vitest";
import { normalizeLencoOperator, normalizeZmPhone } from "../lenco.server";

describe("normalizeLencoOperator", () => {
  it("converts legacy Zambia payment-method values to Lenco API values", () => {
    expect(normalizeLencoOperator("mtn-zambia")).toBe("mtn");
    expect(normalizeLencoOperator("airtel_zambia")).toBe("airtel");
    expect(normalizeLencoOperator("zamtel-zm")).toBe("zamtel");
  });

  it("rejects an operator Lenco cannot process", () => {
    expect(() => normalizeLencoOperator("vodacom")).toThrow(
      "Unsupported Lenco mobile-money operator",
    );
  });
});

describe("normalizeZmPhone", () => {
  it("accepts valid Zambian numbers in any common format", () => {
    expect(normalizeZmPhone("0977 123 456")).toBe("260977123456");
    expect(normalizeZmPhone("0977123456")).toBe("260977123456");
    expect(normalizeZmPhone("+260977123456")).toBe("260977123456");
    expect(normalizeZmPhone("977123456")).toBe("260977123456");
  });

  it("rejects short, long, and wrong-prefix numbers", () => {
    for (const bad of ["097712345", "09771234567", "0881234567", "", "abc"]) {
      expect(() => normalizeZmPhone(bad)).toThrow("valid 10-digit Zambian");
    }
  });
});

import { createHash, createHmac } from "crypto";
import { forwardLencoWebhook, verifyWebhookSignature } from "../lenco.server";

describe("shared webhook routing", () => {
  it("verifies a signature made with this account's token, rejects others", () => {
    const prev = process.env.LENCO_SECRET_KEY;
    process.env.LENCO_SECRET_KEY = "test-main-token";
    delete process.env.LENCO_WEBHOOK_SECRET;
    try {
      const body = JSON.stringify({ event: "collection.successful", data: { reference: "qa-1" } });
      const sign = (token: string) =>
        createHmac("sha512", createHash("sha256").update(token).digest("hex"))
          .update(body)
          .digest("hex");
      expect(verifyWebhookSignature(body, sign("test-main-token"))).toBe(true);
      // A ticket event signed with the tickets account token must NOT verify
      // here — it is forwarded raw and verified by the tickets app instead.
      expect(verifyWebhookSignature(body, sign("test-tickets-token"))).toBe(false);
      expect(verifyWebhookSignature(body, null)).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.LENCO_SECRET_KEY;
      else process.env.LENCO_SECRET_KEY = prev;
    }
  });

  it("forwards raw body + original signature + loop header to tickets", async () => {
    let seen: { url: string; init: any } | null = null;
    const fetchImpl = (async (url: string, init: any) => {
      seen = { url, init };
      return new Response("OK", { status: 200 });
    }) as any;
    const body = '{"event":"collection.successful","data":{"reference":"qa-2"}}';
    const res = await forwardLencoWebhook({
      rawBody: body,
      signature: "abc123",
      target: "https://tickets.wesuplus.com/api/public/lenco-webhook",
      fetchImpl,
    });
    expect(res).toEqual({ ok: true, status: 200 });
    expect(seen!.url).toBe("https://tickets.wesuplus.com/api/public/lenco-webhook");
    expect(seen!.init.body).toBe(body);
    expect(seen!.init.headers["x-lenco-signature"]).toBe("abc123");
    expect(seen!.init.headers["x-wesu-webhook-forward"]).toBe("1");
  });

  it("refuses non-Wesu or non-https forward targets", async () => {
    const fetchImpl = (async () => new Response("OK")) as any;
    for (const target of [
      "https://evil.example.com/api/public/lenco-webhook",
      "http://tickets.wesuplus.com/api/public/lenco-webhook",
      "not a url",
    ]) {
      const res = await forwardLencoWebhook({
        rawBody: "{}",
        signature: "x",
        target,
        fetchImpl,
      });
      expect(res.ok).toBe(false);
    }
  });

  it("reports downstream failure so the caller can 502 for Lenco redelivery", async () => {
    const fetchImpl = (async () => new Response("no", { status: 500 })) as any;
    const res = await forwardLencoWebhook({
      rawBody: "{}",
      signature: "x",
      target: "https://tickets.wesuplus.com/api/public/lenco-webhook",
      fetchImpl,
    });
    expect(res).toEqual({ ok: false, status: 500 });
  });
});
