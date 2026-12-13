-- Gymus shared music board: song recommendations + notes from every
-- signed-in (invite-only) user, visible to all of them.
-- Run once in the Supabase SQL Editor, after supabase/schema.sql and
-- supabase/multiuser.sql (the admin table is used for moderation).

create table if not exists public.gymus_music_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Typed by the poster; email addresses are never shown on the board.
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  artist text not null default '' check (char_length(artist) <= 120),
  link text not null default '' check (
    char_length(link) <= 500
    and (link = '' or link ~* '^https?://')
  ),
  note text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now()
);

create index if not exists gymus_music_posts_created_at_idx
  on public.gymus_music_posts (created_at desc);

alter table public.gymus_music_posts enable row level security;

-- ── Policies ─────────────────────────────────────────────────────────────────
-- Everyone signed in (invite-only accounts) can read the whole board.
drop policy if exists "signed-in users read the music board" on public.gymus_music_posts;
create policy "signed-in users read the music board"
  on public.gymus_music_posts for select
  to authenticated
  using (true);

-- Posts can only be created as yourself.
drop policy if exists "users post as themselves" on public.gymus_music_posts;
create policy "users post as themselves"
  on public.gymus_music_posts for insert
  to authenticated
  with check (auth.uid() = user_id);

-- Owners delete their own posts; admins can delete any post (moderation).
drop policy if exists "owners and admins delete posts" on public.gymus_music_posts;
create policy "owners and admins delete posts"
  on public.gymus_music_posts for delete
  to authenticated
  using (
    auth.uid() = user_id
    or exists (select 1 from public.gymus_admins a where a.user_id = auth.uid())
  );

-- No update policy: posts are immutable; delete and re-post to change one.

-- ── Grants (RLS above decides which rows) ────────────────────────────────────
grant select, insert, delete on public.gymus_music_posts to authenticated;
