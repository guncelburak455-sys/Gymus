-- Gymus shared run summaries: opt-in per run. Only the display name, date,
-- distance and duration are stored — the route, map and start point never
-- leave the phone. Unsharing a run deletes its row.
-- Run once in the Supabase SQL Editor, after supabase/schema.sql.

create table if not exists public.gymus_shared_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Typed by the user on the share screen; emails are never shown.
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  started_at timestamptz not null,
  distance_m integer not null check (distance_m between 1 and 500000),
  duration_s integer not null check (duration_s between 1 and 86400),
  created_at timestamptz not null default now()
);

create index if not exists gymus_shared_runs_started_idx
  on public.gymus_shared_runs (started_at desc);

alter table public.gymus_shared_runs enable row level security;

-- ── Policies ─────────────────────────────────────────────────────────────────
-- Everyone signed in (invite-only accounts) can see shared run summaries.
drop policy if exists "signed-in users read shared runs" on public.gymus_shared_runs;
create policy "signed-in users read shared runs"
  on public.gymus_shared_runs for select
  to authenticated
  using (true);

-- Users share and unshare only their own runs.
drop policy if exists "users share own runs" on public.gymus_shared_runs;
create policy "users share own runs"
  on public.gymus_shared_runs for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "users unshare own runs" on public.gymus_shared_runs;
create policy "users unshare own runs"
  on public.gymus_shared_runs for delete
  to authenticated
  using (auth.uid() = user_id);

-- ── Grants (RLS above decides which rows) ────────────────────────────────────
grant select, insert, delete on public.gymus_shared_runs to authenticated;
