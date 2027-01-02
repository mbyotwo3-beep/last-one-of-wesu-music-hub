/**
 * Google sign-in goes through Supabase Auth directly.
 *
 * The old flow used Lovable's cloud-auth broker (`/~oauth/initiate`),
 * which only exists on Lovable hosting — on wesuplus.com (Vercel) that
 * path 404s, so the Google button could never work in production.
 * Supabase needs the Google provider enabled (Google Cloud OAuth client
 * with redirect URI https://<project>.supabase.co/auth/v1/callback).
 *
 * Web: full-page redirect back to /auth with the pending intent.
 * Native: Google blocks OAuth in embedded WebViews, so the authorize
 * URL opens in the system browser (Capacitor Browser) and returns via
 * the com.wesu.music://login-callback deep link, which the existing
 * auth-deep-link handler exchanges for a session.
 */
export const NATIVE_AUTH_CALLBACK = "com.wesu.music://login-callback";
export const ARTISTS_NATIVE_AUTH_CALLBACK = "com.wesu.artists://login-callback";

/** True when this session entered through the Wesu Artists shell. */
export function isArtistsAppSession(): boolean {
  try {
    return sessionStorage.getItem("wesu_artists_app") === "1";
  } catch {
    return false;
  }
}

/** Deep link that returns auth to the app the user actually opened. */
export function nativeAuthCallback(isArtistsApp = false): string {
  return isArtistsApp ? ARTISTS_NATIVE_AUTH_CALLBACK : NATIVE_AUTH_CALLBACK;
}

export interface GoogleIntent {
  redirect?: string;
  action?: string;
  artistId?: string;
  itemId?: string;
  itemType?: string;
  invite?: string;
}

export function googleRedirectTo(
  isNative: boolean,
  origin: string,
  intent: GoogleIntent,
  isArtistsApp = false,
): string {
  if (isNative) return nativeAuthCallback(isArtistsApp);
  const returnTo = new URL("/auth", origin);
  if (intent.redirect) returnTo.searchParams.set("redirect", intent.redirect);
  if (intent.action) returnTo.searchParams.set("action", intent.action);
  if (intent.artistId) returnTo.searchParams.set("artistId", intent.artistId);
  if (intent.itemId) returnTo.searchParams.set("itemId", intent.itemId);
  if (intent.itemType) returnTo.searchParams.set("itemType", intent.itemType);
  if (intent.invite) returnTo.searchParams.set("invite", intent.invite);
  return returnTo.toString();
}

/**
 * Terms gate for Google sign-in: agreement comes BEFORE Google loads.
 * Not agreed → no OAuth call, no navigation, no error page — the auth
 * screen shows this prompt inline next to the button and highlights
 * the consent checkbox instead.
 */
export const GOOGLE_TERMS_PROMPT =
  "Please tick “I have read and agree” above first — then tap Continue with Google.";

export function googleTermsGate(agreedToTerms: boolean): {
  canContinue: boolean;
  prompt: string | null;
} {
  return agreedToTerms
    ? { canContinue: true, prompt: null }
    : { canContinue: false, prompt: GOOGLE_TERMS_PROMPT };
}

export function friendlyGoogleError(message: string): string {
  if (/unsupported provider|provider is not enabled/i.test(message)) {
    return "Google sign-in is being switched on — please sign in with email for now.";
  }
  return message || "Google sign-in failed";
}
