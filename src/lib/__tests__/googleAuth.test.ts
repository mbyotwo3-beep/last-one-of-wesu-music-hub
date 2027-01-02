import { describe, expect, it } from "vitest";
import {
  friendlyGoogleError,
  googleRedirectTo,
  googleTermsGate,
  GOOGLE_TERMS_PROMPT,
  ARTISTS_NATIVE_AUTH_CALLBACK,
  NATIVE_AUTH_CALLBACK,
  nativeAuthCallback,
} from "../google-auth";

describe("googleRedirectTo", () => {
  it("native returns via the app deep link", () => {
    expect(googleRedirectTo(true, "https://www.wesuplus.com", {})).toBe(NATIVE_AUTH_CALLBACK);
  });
  it("native Wesu Artists returns via the artists deep link, not Wesu+", () => {
    expect(googleRedirectTo(true, "https://www.wesuplus.com", {}, true)).toBe(
      ARTISTS_NATIVE_AUTH_CALLBACK,
    );
    expect(nativeAuthCallback(true)).toBe("com.wesu.artists://login-callback");
    expect(nativeAuthCallback(false)).toBe(NATIVE_AUTH_CALLBACK);
  });
  it("web returns to /auth carrying the pending intent", () => {
    const url = new URL(
      googleRedirectTo(false, "https://www.wesuplus.com", {
        redirect: "/dashboard",
        action: "save",
        itemId: "abc",
        itemType: "song",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://www.wesuplus.com/auth");
    expect(url.searchParams.get("redirect")).toBe("/dashboard");
    expect(url.searchParams.get("action")).toBe("save");
    expect(url.searchParams.get("itemId")).toBe("abc");
  });
  it("never points at the Lovable broker path", () => {
    expect(googleRedirectTo(false, "https://www.wesuplus.com", {})).not.toContain("~oauth");
  });
});

describe("friendlyGoogleError", () => {
  it("maps a disabled provider to a plain message", () => {
    expect(friendlyGoogleError("Unsupported provider: provider is not enabled")).toContain("email");
  });
});

describe("googleTermsGate", () => {
  it("blocks Google before agreement, with an inline prompt (no error page)", () => {
    const gate = googleTermsGate(false);
    expect(gate.canContinue).toBe(false);
    expect(gate.prompt).toBe(GOOGLE_TERMS_PROMPT);
    expect(gate.prompt).toContain("agree");
  });
  it("allows Google once terms are agreed", () => {
    expect(googleTermsGate(true)).toEqual({ canContinue: true, prompt: null });
  });
});
