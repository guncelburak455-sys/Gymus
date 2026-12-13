-- Gymus social extras: chat reactions, shared programmes, training reminders,
-- friend-finished notifications. Run once in the Supabase SQL Editor.

-- Chat reactions -------------------------------------------------------------
create table if not exists public.gymus_chat_reactions (
  message_id uuid not null references public.gymus_chat_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  emoji text not null check (emoji in ('🔥','💪','👏')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);
alter table public.gymus_chat_reactions enable row level security;
drop policy if exists "reactions read signed in" on public.gymus_chat_reactions;
create policy "reactions read signed in" on public.gymus_chat_reactions
  for select to authenticated using (true);
drop policy if exists "reactions insert own" on public.gymus_chat_reactions;
create policy "reactions insert own" on public.gymus_chat_reactions
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "reactions delete own" on public.gymus_chat_reactions;
create policy "reactions delete own" on public.gymus_chat_reactions
  for delete to authenticated using (user_id = auth.uid());
alter table public.gymus_chat_reactions replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.gymus_chat_reactions;
exception when duplicate_object then null; end $$;

-- Shared programmes ----------------------------------------------------------
create table if not exists public.gymus_shared_programs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  name text not null check (char_length(name) between 1 and 80),
  payload jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.gymus_shared_programs enable row level security;
drop policy if exists "shared programs read signed in" on public.gymus_shared_programs;
create policy "shared programs read signed in" on public.gymus_shared_programs
  for select to authenticated using (true);
drop policy if exists "shared programs insert own" on public.gymus_shared_programs;
create policy "shared programs insert own" on public.gymus_shared_programs
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "shared programs delete own" on public.gymus_shared_programs;
create policy "shared programs delete own" on public.gymus_shared_programs
  for delete to authenticated using (user_id = auth.uid());

-- Training reminders ---------------------------------------------------------
create table if not exists public.gymus_reminder_prefs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  hour int not null default 17 check (hour between 0 and 23),
  minute int not null default 0 check (minute in (0, 15, 30, 45)),
  days int[] not null default '{1,2,4,5}',
  timezone text not null default 'Europe/Berlin',
  updated_at timestamptz not null default now()
);
alter table public.gymus_reminder_prefs enable row level security;
drop policy if exists "reminder prefs own" on public.gymus_reminder_prefs;
create policy "reminder prefs own" on public.gymus_reminder_prefs
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Server-only logs/config ----------------------------------------------------
create table if not exists public.gymus_workout_push_log (
  user_id uuid not null,
  day date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.gymus_workout_push_log enable row level security;

create table if not exists public.gymus_reminder_log (
  user_id uuid not null,
  day date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.gymus_reminder_log enable row level security;

alter table public.gymus_push_config add column if not exists reminder_secret text;
update public.gymus_push_config
  set reminder_secret = md5(random()::text || clock_timestamp()::text)
  where id = 1 and reminder_secret is null;

-- Every 15 minutes, ask the push function to send due reminders. The call
-- carries the publishable anon key (for JWT verification) plus a secret that
-- only exists in this database and the function's service-role read.
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$
declare
  secret text;
  anon text := 'sb_publishable_aPLLImCBVU1hxrJlFuAEJQ_zUx_-c58';
begin
  select reminder_secret into secret from public.gymus_push_config where id = 1;
  if secret is null then
    raise notice 'gymus_push_config row missing; open the app once, then re-run this file';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'gymus-reminders';
  perform cron.schedule('gymus-reminders', '*/15 * * * *', format(
    $job$select net.http_post(
      url := 'https://oqzbtduiiadglhdcrxki.supabase.co/functions/v1/gymus-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer %s',
        'apikey', '%s',
        'x-reminder-secret', '%s'),
      body := jsonb_build_object('action', 'reminders'))$job$,
    anon, anon, secret));
end $$;
