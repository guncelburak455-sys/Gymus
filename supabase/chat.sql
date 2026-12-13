-- Gymus shared chat: one room for every signed-in (invite-only) user.
-- Run once in the Supabase SQL Editor, after supabase/schema.sql and
-- supabase/multiuser.sql (the admin table is used for moderation).

create table if not exists public.gymus_chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Typed by the sender; email addresses are never shown in chat.
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  body text not null check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);

create index if not exists gymus_chat_messages_created_at_idx
  on public.gymus_chat_messages (created_at desc);

alter table public.gymus_chat_messages enable row level security;
-- Full row in Realtime DELETE events, so clients know which message went.
alter table public.gymus_chat_messages replica identity full;

-- ── Policies ─────────────────────────────────────────────────────────────────
-- Everyone signed in (invite-only accounts) can read the whole room.
drop policy if exists "signed-in users read chat" on public.gymus_chat_messages;
create policy "signed-in users read chat"
  on public.gymus_chat_messages for select
  to authenticated
  using (true);

-- Messages can only be sent as yourself.
drop policy if exists "users chat as themselves" on public.gymus_chat_messages;
create policy "users chat as themselves"
  on public.gymus_chat_messages for insert
  to authenticated
  with check (auth.uid() = user_id);

-- Owners delete their own messages; admins can delete any (moderation).
drop policy if exists "owners and admins delete chat messages" on public.gymus_chat_messages;
create policy "owners and admins delete chat messages"
  on public.gymus_chat_messages for delete
  to authenticated
  using (
    auth.uid() = user_id
    or exists (select 1 from public.gymus_admins a where a.user_id = auth.uid())
  );

-- No update policy: messages are immutable; delete and re-send to change one.

-- ── Grants (RLS above decides which rows) ────────────────────────────────────
grant select, insert, delete on public.gymus_chat_messages to authenticated;

-- ── Realtime: stream inserts/deletes to signed-in clients ───────────────────
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'gymus_chat_messages'
  ) then
    alter publication supabase_realtime add table public.gymus_chat_messages;
  end if;
end $$;
