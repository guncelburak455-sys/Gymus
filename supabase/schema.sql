-- Gymus optional cloud sync schema.
--
-- Run this once in your Supabase project's SQL editor
-- (Dashboard → SQL Editor → New query → paste → Run).
-- It is safe to run again: existing table/policies are kept or replaced.
--
-- One row per user holds the whole Gymus snapshot (the same JSON shape as
-- the backup file). `revision` increases on every push and is used by the
-- app to detect that another device synced in between (conflict detection).

create table if not exists public.gymus_sync (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null,
  revision   bigint not null default 1,
  updated_at timestamptz not null default now(),
  device_id  text
);

-- Row Level Security is what makes the anon/publishable key safe to ship in
-- the app: with these policies, a signed-in user can only ever read or write
-- the row whose user_id is their own auth uid. There is deliberately no
-- delete policy; deleting the auth user cascades to this row.
alter table public.gymus_sync enable row level security;

drop policy if exists "gymus_sync_select_own" on public.gymus_sync;
create policy "gymus_sync_select_own"
  on public.gymus_sync
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "gymus_sync_insert_own" on public.gymus_sync;
create policy "gymus_sync_insert_own"
  on public.gymus_sync
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "gymus_sync_update_own" on public.gymus_sync;
create policy "gymus_sync_update_own"
  on public.gymus_sync
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
