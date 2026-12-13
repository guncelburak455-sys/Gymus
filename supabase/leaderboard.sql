-- Gymus weekly leaderboard: opt-in only. A row exists only for users who
-- explicitly joined on the Leaderboard screen; leaving deletes their rows.
-- Only the display name, the week's total training minutes and the workout
-- count are shared — never exercises, weights or notes.
-- Run once in the Supabase SQL Editor, after supabase/schema.sql.

create table if not exists public.gymus_leaderboard (
  user_id uuid not null references auth.users (id) on delete cascade,
  week_start date not null,
  -- Typed by the user on the consent screen; emails are never shown.
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  minutes integer not null default 0 check (minutes between 0 and 10080),
  workouts integer not null default 0 check (workouts between 0 and 50),
  updated_at timestamptz not null default now(),
  primary key (user_id, week_start)
);

create index if not exists gymus_leaderboard_week_idx
  on public.gymus_leaderboard (week_start, minutes desc);

alter table public.gymus_leaderboard enable row level security;

-- ── Policies ─────────────────────────────────────────────────────────────────
-- Everyone signed in (invite-only accounts) can see who joined the board.
drop policy if exists "signed-in users read leaderboard" on public.gymus_leaderboard;
create policy "signed-in users read leaderboard"
  on public.gymus_leaderboard for select
  to authenticated
  using (true);

-- Users publish, update and remove only their own row (join / leave).
drop policy if exists "users publish own leaderboard row" on public.gymus_leaderboard;
create policy "users publish own leaderboard row"
  on public.gymus_leaderboard for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "users update own leaderboard row" on public.gymus_leaderboard;
create policy "users update own leaderboard row"
  on public.gymus_leaderboard for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "users remove own leaderboard row" on public.gymus_leaderboard;
create policy "users remove own leaderboard row"
  on public.gymus_leaderboard for delete
  to authenticated
  using (auth.uid() = user_id);

-- ── Grants (RLS above decides which rows) ────────────────────────────────────
grant select, insert, update, delete on public.gymus_leaderboard to authenticated;
