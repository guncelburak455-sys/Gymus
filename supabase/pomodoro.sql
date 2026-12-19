-- Gymus pomodoro end notifications: one scheduled timer per user.
-- pg_cron asks the gymus-push function every minute for due timers;
-- the function deletes the row and pushes to the user's devices, so the
-- notification arrives even with the app closed / phone locked.
create table if not exists public.gymus_pomodoro_timers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  phase text not null check (phase in ('work', 'break', 'long')),
  subject text not null default '',
  end_at timestamptz not null
);
alter table public.gymus_pomodoro_timers enable row level security;
-- No policies: only the Edge Function (service role) touches this table.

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
  perform cron.unschedule(jobid) from cron.job where jobname = 'gymus-pomodoro';
  perform cron.schedule('gymus-pomodoro', '* * * * *', format(
    $job$select net.http_post(
      url := 'https://oqzbtduiiadglhdcrxki.supabase.co/functions/v1/gymus-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer %s',
        'apikey', '%s',
        'x-reminder-secret', '%s'),
      body := jsonb_build_object('action', 'pomodoro-due'))$job$,
    anon, anon, secret));
end $$;
