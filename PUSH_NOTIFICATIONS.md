# Push notifications — what works, what is gated

Two channels, one subscription table (`public.push_subscriptions`), one
staff broadcast (Superadmin → Overview → "Push notification broadcast").

## Web Push (browsers + installed PWA) — ready, one secret to set

- Listeners turn it on from **Profile → Notifications**
  (`src/components/PushNotificationsCard.tsx` → `src/lib/push-client.ts`).
  Subscribing uses the VAPID **public** key committed in
  `src/lib/push-config.ts`; no env needed to subscribe.
- `public/sw.js` handles `push` (shows the notification),
  `notificationclick` (focuses/opens the app at a same-origin path), and
  `pushsubscriptionchange` (re-subscribes; the profile page re-binds the
  subscription to the signed-in account).
- Sending is `sendPushBroadcast` in `src/lib/push.functions.ts`
  (staff-only, audit-logged, dead subscriptions pruned on 404/410).
  Encryption is RFC 8291 aes128gcm + RFC 8292 VAPID on WebCrypto
  (`src/lib/web-push.server.ts`), pinned byte-for-byte to the RFC 8291
  §5 worked example in `src/lib/__tests__/pushNotifications.test.ts`.

**Gate (CEO, one step):** set the server env var on the deployment
(Vercel → project → Settings → Environment Variables, Production):

```
VAPID_PRIVATE_KEY=<value from the secure key file>
```

The keypair was generated 2026-12-27; the private key is stored outside
this repo in `~/workspace/secure/wesu-vapid.json` (mode 0600) on the
build machine. It must never be committed, pasted into chat, or put in a
`VITE_`-prefixed variable. Optional: `VAPID_SUBJECT` (defaults to
`mailto:info@wesuplus.com`). Until the env var is set, broadcasts report
"gated" and send nothing — subscribing still works, so the audience can
build up first. Redeploy/restart after setting env so functions pick it up.

Also apply the migration before first use (parent deploy step):
`supabase/migrations/20261227190000_push_subscriptions.sql` — table, RLS
(own rows only), explicit grants (authenticated CRUD, service_role full,
anon none).

Notes: iPhone/iPad web push requires iOS 16.4+ **and** Wesu+ added to
the Home Screen; the card explains this when unsupported. Rotating the
VAPID keypair invalidates all existing subscriptions — only rotate
deliberately.

## Native app (Android FCM / iOS APNs) — wired, Firebase/APNs gated

Already in place:

- `@capacitor/push-notifications` 8.1.4 installed; Android Gradle wiring
  committed (`android/capacitor.settings.gradle`,
  `android/app/capacitor.build.gradle`); plugin registered by
  `cap update android`. `POST_NOTIFICATIONS` permission was already in
  the manifest; FCM default icon/colour meta-data added.
- `capacitor.config.ts` sets `PushNotifications.presentationOptions`.
- The profile card drives the native flow through the Capacitor bridge
  (permission → `register()` → token saved as kind `fcm`/`apns` in the
  same table). Until Firebase exists, `register()` fails and the card
  says so honestly instead of faking "on".
- The broadcast counts native rows and reports them as
  `skippedNative` — never silently dropped.

**Gates (CEO):**

1. Create a Firebase project, add an Android app with package
   `com.wesu.music`, download **`google-services.json`** into
   `android/app/` (the build already applies the google-services plugin
   when the file exists — see the try/catch in `android/app/build.gradle`).
   Then rebuild/republish the app; registration starts producing tokens.
2. For server-side FCM sending: create a Firebase **service account**
   (Project settings → Service accounts) and set its JSON as a server
   secret (e.g. `FCM_SERVICE_ACCOUNT_JSON` on Vercel). The sender code
   for FCM HTTP v1 is **not** written yet — it lands once the secret
   exists to test against; the broadcast already surfaces the skipped
   count so the gap is visible.
3. iOS: enable Push Notifications capability + APNs key in the Apple
   developer account, `cap update ios` on the Mac, upload the APNs key
   to Firebase (or send via APNs directly). Not started.

## Payload rules

Title ≤ 80 chars, body ≤ 240, `url` must be a same-origin path
(anything else collapses to `/` — a notification can never open an
external site). TTL 24h, urgency normal.
