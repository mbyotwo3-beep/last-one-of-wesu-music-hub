-- Admin replies to support messages. Each reply is addressed to the
-- sender's account email (or the email they gave), cc'd to and
-- reply-to support@wesuplus.com so the thread stays with support.
create table if not exists public.support_replies (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.support_messages(id) on delete cascade,
  body text not null check (char_length(body) > 0 and char_length(body) <= 5000),
  sent_to text not null,
  cc text not null default 'support@wesuplus.com',
  reply_to text not null default 'support@wesuplus.com',
  email_status text not null default 'stored',
  created_by uuid null,
  created_at timestamptz not null default now()
);
grant select, insert, update, delete on public.support_replies to authenticated;
grant select, insert, update, delete on public.support_replies to service_role;
alter table public.support_replies enable row level security;
drop policy if exists "Staff can read support replies" on public.support_replies;
create policy "Staff can read support replies" on public.support_replies
  for select to authenticated using (private.is_staff(auth.uid()));
drop policy if exists "Staff can create support replies" on public.support_replies;
create policy "Staff can create support replies" on public.support_replies
  for insert to authenticated with check (private.is_staff(auth.uid()));
create index if not exists support_replies_message_id_idx on public.support_replies(message_id, created_at);

drop policy if exists "Users can read replies on own tickets" on public.support_replies;
create policy "Users can read replies on own tickets" on public.support_replies
  for select to authenticated using (
    exists (
      select 1 from public.support_messages m
      where m.id = message_id
        and (m.user_id = auth.uid() or lower(m.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
    )
  );
