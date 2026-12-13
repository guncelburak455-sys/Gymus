-- Events with RSVP voting for signed-in invitees.
-- Run in Supabase SQL Editor. Safe to re-run.

create table if not exists public.gymus_events (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null,
  creator_name text not null check (char_length(creator_name) between 1 and 40),
  title text not null check (char_length(title) between 1 and 120),
  place text not null default '' check (char_length(place) <= 120),
  starts_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table if not exists public.gymus_event_rsvps (
  event_id uuid not null references public.gymus_events(id) on delete cascade,
  user_id uuid not null,
  display_name text not null check (char_length(display_name) between 1 and 40),
  status text not null check (status in ('coming','not_coming')),
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
alter table public.gymus_events enable row level security;
alter table public.gymus_event_rsvps enable row level security;

drop policy if exists "events read" on public.gymus_events;
create policy "events read" on public.gymus_events for select to authenticated using (true);
drop policy if exists "events insert own" on public.gymus_events;
create policy "events insert own" on public.gymus_events for insert to authenticated
  with check (creator_id = auth.uid());
drop policy if exists "events delete own or admin" on public.gymus_events;
create policy "events delete own or admin" on public.gymus_events for delete to authenticated
  using (creator_id = auth.uid()
    or exists (select 1 from public.gymus_admins a where a.user_id = auth.uid()));

drop policy if exists "rsvps read" on public.gymus_event_rsvps;
create policy "rsvps read" on public.gymus_event_rsvps for select to authenticated using (true);
drop policy if exists "rsvps insert own" on public.gymus_event_rsvps;
create policy "rsvps insert own" on public.gymus_event_rsvps for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "rsvps update own" on public.gymus_event_rsvps;
create policy "rsvps update own" on public.gymus_event_rsvps for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "rsvps delete own" on public.gymus_event_rsvps;
create policy "rsvps delete own" on public.gymus_event_rsvps for delete to authenticated
  using (user_id = auth.uid());

-- One push per event, enforced by primary key (server-only table).
create table if not exists public.gymus_event_push_log (
  event_id uuid primary key references public.gymus_events(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.gymus_event_push_log enable row level security;
