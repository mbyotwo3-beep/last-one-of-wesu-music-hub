/**
 * Client-side push subscription: Web Push in browsers / installed PWAs,
 * native FCM/APNs inside the Capacitor app.
 *
 * Native goes through the Capacitor runtime bridge (window.Capacitor
 * .Plugins.PushNotifications) — the same no-npm-import pattern as
 * native-audio.ts, so the web bundle carries no plugin code. The plugin
 * itself (@capacitor/push-notifications) is in the Android project; it
 * only produces a token once google-services.json (Firebase project)
 * is added — until then register() rejects and the UI says so honestly
 * instead of pretending notifications are on. See PUSH_NOTIFICATIONS.md.
 *
 * The server functions are injected by the component (useServerFn) so
 * this module stays framework-free and unit-testable.
 */
import { base64UrlToBytes, vapidPublicKey } from "./push-config";

export interface PushServerApi {
  save: (input: {
    data: {
      kind: "webpush" | "fcm" | "apns";
      endpoint: string;
      p256dh?: string | null;
      auth?: string | null;
      userAgent?: string | null;
    };
  }) => Promise<unknown>;
  remove: (input: { data: { endpoint: string } }) => Promise<unknown>;
}

export type PushPermissionState = "granted" | "denied" | "prompt" | "unsupported";

export interface PushState {
  /** "web" = Web Push, "native" = Capacitor app, "none" = cannot receive. */
  channel: "web" | "native" | "none";
  permission: PushPermissionState;
  subscribed: boolean;
  /** Why not, in listener language, when channel is "none". */
  unsupportedReason?: string;
}

type NativePushPlugin = {
  checkPermissions: () => Promise<{ receive: PushPermissionState }>;
  requestPermissions: () => Promise<{ receive: PushPermissionState }>;
  register: () => Promise<void>;
  unregister: () => Promise<void>;
  addListener: (
    event: string,
    cb: (data: any) => void,
  ) => Promise<{ remove: () => Promise<void> }>;
};

function nativePushPlugin(): NativePushPlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (window as any).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  return (cap.Plugins?.PushNotifications as NativePushPlugin) ?? null;
}

export function isNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  return !!(window as any).Capacitor?.isNativePlatform?.();
}

function webPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

async function serviceWorkerRegistration(): Promise<ServiceWorkerRegistration> {
  // offline-shell.ts registers /sw.js on boot; registering again with the
  // same scope is a no-op that returns the existing registration, and it
  // covers the case where this runs before that boot path.
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  return navigator.serviceWorker.register("/sw.js", { scope: "/" });
}

export async function getPushState(): Promise<PushState> {
  const native = nativePushPlugin();
  if (native) {
    try {
      const { receive } = await native.checkPermissions();
      return {
        channel: "native",
        permission: receive,
        // The OS token lives server-side; permission granted + a stored
        // token flag is the honest local signal we have.
        subscribed: receive === "granted" && !!localStorage.getItem("wesu:push-native-token"),
      };
    } catch {
      return { channel: "native", permission: "unsupported", subscribed: false };
    }
  }
  if (isNativeApp()) {
    // Installed app without the push plugin in this build.
    return {
      channel: "none",
      permission: "unsupported",
      subscribed: false,
      unsupportedReason: "Push notifications need the next app update.",
    };
  }
  if (!webPushSupported()) {
    return {
      channel: "none",
      permission: "unsupported",
      subscribed: false,
      unsupportedReason:
        "This browser can't receive push notifications. On iPhone, add Wesu+ to your Home Screen first, then turn notifications on here.",
    };
  }
  const permission = Notification.permission as PushPermissionState;
  let subscribed = false;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    subscribed = !!(await reg?.pushManager.getSubscription());
  } catch {
    subscribed = false;
  }
  return { channel: "web", permission, subscribed };
}

/** Subscribe this device and store the subscription server-side. */
export async function subscribeToPush(api: PushServerApi): Promise<PushState> {
  const native = nativePushPlugin();
  if (native) return subscribeNative(native, api);
  if (!webPushSupported()) throw new Error("Push notifications are not supported here");

  const permission = await Notification.requestPermission();
  if (permission !== "granted")
    throw new Error(
      permission === "denied"
        ? "Notifications are blocked for Wesu+ in your browser settings"
        : "Notification permission was not granted",
    );
  const reg = await serviceWorkerRegistration();
  await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const subscription =
    existing ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(vapidPublicKey()) as BufferSource,
    }));
  const keys = subscription.toJSON().keys;
  if (!keys?.p256dh || !keys?.auth) throw new Error("Browser returned an incomplete subscription");
  await api.save({
    data: {
      kind: "webpush",
      endpoint: subscription.endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      userAgent: navigator.userAgent,
    },
  });
  return { channel: "web", permission: "granted", subscribed: true };
}

async function subscribeNative(native: NativePushPlugin, api: PushServerApi): Promise<PushState> {
  let { receive } = await native.checkPermissions();
  if (receive === "prompt") ({ receive } = await native.requestPermissions());
  if (receive !== "granted")
    throw new Error("Notifications are off for Wesu+ in your phone settings");

  const platform = (window as any).Capacitor?.getPlatform?.() as string | undefined;
  const kind = platform === "ios" ? "apns" : "fcm";

  const token = await new Promise<string>((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(
          new Error(
            "This build can't register for push yet (Firebase setup pending). Web notifications still work in your browser.",
          ),
        );
      }
    }, 15000);
    void native.addListener("registration", (data: { value: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(data.value);
    });
    void native.addListener("registrationError", (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(
        new Error(
          "This build can't register for push yet (Firebase setup pending). Web notifications still work in your browser.",
        ),
      );
      void err;
    });
    native.register().catch((err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(err instanceof Error ? err : new Error("Push registration failed"));
    });
  });

  await api.save({ data: { kind, endpoint: token, userAgent: navigator.userAgent } });
  try {
    localStorage.setItem("wesu:push-native-token", token);
  } catch {
    /* private mode: state just won't persist locally */
  }
  return { channel: "native", permission: "granted", subscribed: true };
}

/** Unsubscribe this device (browser subscription + server row). */
export async function unsubscribeFromPush(api: PushServerApi): Promise<PushState> {
  const native = nativePushPlugin();
  if (native) {
    const token = (() => {
      try {
        return localStorage.getItem("wesu:push-native-token");
      } catch {
        return null;
      }
    })();
    if (token) await api.remove({ data: { endpoint: token } }).catch(() => undefined);
    await native.unregister().catch(() => undefined);
    try {
      localStorage.removeItem("wesu:push-native-token");
    } catch {
      /* ignore */
    }
    const { receive } = await native.checkPermissions().catch(() => ({ receive: "prompt" as const }));
    return { channel: "native", permission: receive, subscribed: false };
  }
  const reg = await navigator.serviceWorker.getRegistration("/");
  const subscription = await reg?.pushManager.getSubscription();
  if (subscription) {
    await api.remove({ data: { endpoint: subscription.endpoint } }).catch(() => undefined);
    await subscription.unsubscribe().catch(() => undefined);
  }
  return {
    channel: "web",
    permission: (typeof Notification !== "undefined"
      ? Notification.permission
      : "unsupported") as PushPermissionState,
    subscribed: false,
  };
}

/**
 * Re-save the current web subscription (idempotent upsert). Called on
 * profile load for already-subscribed devices so a subscription created
 * before sign-in, or rotated by pushsubscriptionchange, is always bound
 * to the signed-in listener. No-op when not subscribed.
 */
export async function syncWebPushSubscription(api: PushServerApi): Promise<void> {
  if (isNativeApp() || !webPushSupported() || Notification.permission !== "granted") return;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const subscription = await reg?.pushManager.getSubscription();
  const keys = subscription?.toJSON().keys;
  if (!subscription || !keys?.p256dh || !keys?.auth) return;
  await api.save({
    data: {
      kind: "webpush",
      endpoint: subscription.endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      userAgent: navigator.userAgent,
    },
  });
}

