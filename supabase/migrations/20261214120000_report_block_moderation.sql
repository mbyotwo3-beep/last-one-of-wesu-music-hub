-- Report / block / moderation queue (Play + Apple UGC compliance).
--
-- Store rules for user-generated content require: a way to report
-- objectionable content, a way to block abusive users (blocked content
-- hidden from the blocker), and timely moderation action. This migration
-- adds the two tables behind those features.
--
-- RLS is the gate: reporters only ever see their own reports, blockers
-- only their own blocks, staff (admin/superadmin) see and resolve the
-- report queue. Explicit scoped GRANTs to authenticated only — never
-- anon, never public (2026-10-30 Supabase Data API rule).

create schema if not exists private;
grant usage on schema private to anon, authenticated, service_role;

create or replace function private.is_staff(_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role in ('admin','superadmin'))
$$;

grant execute on function private.is_staff(uuid) to anon, authenticated, service_role;

-- ---------- Reports ----------
create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  target_type text not null check (target_type in ('song','artist','album','playlist','user')),
  target_id uuid not null,
  -- Resolved server-side at insert time so a ban action does not need to
  -- re-derive ownership after content may have been removed.
  target_user_id uuid null,
  reason text not null check (reason in (
    'copyright','explicit_content','harassment','hate_speech',
    'spam_scam','impersonation','violence','other'
  )),
  details text null check (details is null or char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open','actioned','dismissed')),
  resolution_note text null check (resolution_note is null or char_length(resolution_note) <= 1000),
  reviewed_by uuid null,
  reviewed_at timestamptz null,
  created_at timestamptz not null default now()
);

-- One open report per reporter per target — repeat taps update nothing
-- and cannot flood the queue.
create unique index if not exists content_reports_one_open_per_reporter
  on public.content_reports (reporter_id, target_type, target_id)
  where status = 'open';

create index if not exists content_reports_queue_idx
  on public.content_reports (status, created_at desc);

alter table public.content_reports enable row level security;

grant select, insert, update, delete on public.content_reports to authenticated;
grant select, insert, update, delete on public.content_reports to service_role;

drop policy if exists "Reporters insert own reports" on public.content_reports;
create policy "Reporters insert own reports"
  on public.content_reports for insert
  to authenticated
  with check (reporter_id = auth.uid() and status = 'open');

drop policy if exists "Reporters read own reports" on public.content_reports;
create policy "Reporters read own reports"
  on public.content_reports for select
  to authenticated
  using (reporter_id = auth.uid() or private.is_staff(auth.uid()));

drop policy if exists "Staff resolve reports" on public.content_reports;
create policy "Staff resolve reports"
  on public.content_reports for update
  to authenticated
  using (private.is_staff(auth.uid()))
  with check (private.is_staff(auth.uid()));

-- ---------- Blocks ----------
-- A block targets an artist profile (what listeners see) and/or the
-- underlying user account. At least one must be set.
create table if not exists public.user_blocks (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_user_id uuid null,
  blocked_artist_id uuid null references public.artists(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (blocked_user_id is not null or blocked_artist_id is not null),
  check (blocked_user_id is null or blocked_user_id <> blocker_id)
);

create unique index if not exists user_blocks_unique_artist
  on public.user_blocks (blocker_id, blocked_artist_id)
  where blocked_artist_id is not null;

create unique index if not exists user_blocks_unique_user
  on public.user_blocks (blocker_id, blocked_user_id)
  where blocked_user_id is not null and blocked_artist_id is null;

create index if not exists user_blocks_blocker_idx
  on public.user_blocks (blocker_id);

alter table public.user_blocks enable row level security;

grant select, insert, update, delete on public.user_blocks to authenticated;
grant select, insert, update, delete on public.user_blocks to service_role;

drop policy if exists "Users manage own blocks" on public.user_blocks;
create policy "Users manage own blocks"
  on public.user_blocks for all
  to authenticated
  using (blocker_id = auth.uid())
  with check (blocker_id = auth.uid());
