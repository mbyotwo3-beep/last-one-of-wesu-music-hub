-- Push notification subscriptions (Web Push VAPID + native FCM/APNs tokens).
--
-- One row per device/browser subscription. `kind`:
--   'webpush' — endpoint is the push-service URL, p256dh/auth are the
--               RFC 8291 subscription keys (both required).
--   'fcm'     — endpoint is the Firebase registration token (Android app).
--   'apns'    — endpoint is the APNs device token (iOS app, future).
-- Native rows carry no p256dh/auth.
--
-- RLS: a listener manages ONLY their own rows. The broadcast sender runs
-- server-side with the service role (bypasses RLS) after a staff check in
-- src/lib/push.functions.ts — staff get no direct read here, so endpoints
-- (which are bearer-like delivery addresses) are never enumerable from a
-- browser session.
--
-- Grants are explicit (Supabase no longer auto-exposes new public tables
-- to the Data API): authenticated gets row-scoped CRUD via RLS, anon gets
-- nothing, service_role gets full access for the sender/pruner.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('webpush', 'fcm', 'apns')),
  endpoint text not null unique,
  p256dh text null,
  auth text null,
  user_agent text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_subscriptions_webpush_keys check (
    kind <> 'webpush' or (p256dh is not null and auth is not null)
  ),
  constraint push_subscriptions_endpoint_len check (char_length(endpoint) between 8 and 2048)
);

create index if not exists push_subscriptions_user_id_idx
  on public.push_subscriptions (user_id);
create index if not exists push_subscriptions_kind_idx
  on public.push_subscriptions (kind);

alter table public.push_subscriptions enable row level security;

grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;
revoke all on public.push_subscriptions from anon;

drop policy if exists "Users read own push subscriptions" on public.push_subscriptions;
create policy "Users read own push subscriptions"
  on public.push_subscriptions for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "Users insert own push subscriptions" on public.push_subscriptions;
create policy "Users insert own push subscriptions"
  on public.push_subscriptions for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Users update own push subscriptions" on public.push_subscriptions;
create policy "Users update own push subscriptions"
  on public.push_subscriptions for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Users delete own push subscriptions" on public.push_subscriptions;
create policy "Users delete own push subscriptions"
  on public.push_subscriptions for delete
  to authenticated
  using (user_id = auth.uid());
