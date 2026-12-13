-- Gymus multi-user hosting: invite-only sign-ups + per-user Muse read keys.
-- Run once in the Supabase SQL Editor BEFORE re-enabling sign-ups and while
-- the project owner is still the only user (the seed at the bottom makes the
-- existing user(s) admins). Then configure Authentication > Hooks >
-- Before User Created as a Postgres function: public.hook_require_invite_code

-- ── Tables ───────────────────────────────────────────────────────────────────
create table if not exists public.gymus_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.gymus_invites (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  -- No FK: the before-user-created hook sets this before the auth.users row exists.
  used_by uuid,
  used_at timestamptz
);

create table if not exists public.gymus_read_keys (
  user_id uuid primary key references auth.users (id) on delete cascade,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.gymus_admins enable row level security;
alter table public.gymus_invites enable row level security;
alter table public.gymus_read_keys enable row level security;

-- ── Policies ─────────────────────────────────────────────────────────────────
drop policy if exists "admins read own row" on public.gymus_admins;
create policy "admins read own row"
  on public.gymus_admins for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "admins manage invites" on public.gymus_invites;
create policy "admins manage invites"
  on public.gymus_invites for all
  to authenticated
  using (exists (select 1 from public.gymus_admins a where a.user_id = auth.uid()))
  with check (exists (select 1 from public.gymus_admins a where a.user_id = auth.uid()));

-- The auth hook runs as supabase_auth_admin and must read/mark invites.
drop policy if exists "auth admin manages invites" on public.gymus_invites;
create policy "auth admin manages invites"
  on public.gymus_invites for all
  to supabase_auth_admin
  using (true)
  with check (true);

drop policy if exists "users manage own read key" on public.gymus_read_keys;
create policy "users manage own read key"
  on public.gymus_read_keys for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ── Grants (RLS above decides which rows) ────────────────────────────────────
grant select on public.gymus_admins to authenticated;
grant select, insert, update, delete on public.gymus_invites to authenticated;
grant select, insert, update, delete on public.gymus_read_keys to authenticated;
grant usage on schema public to supabase_auth_admin;
grant all on public.gymus_invites to supabase_auth_admin;

-- ── Invite gate: Before User Created hook ────────────────────────────────────
-- The app sends the code as signUp options.data.invite_code, which arrives
-- here as user.user_metadata.invite_code. Codes are stored as SHA-256 hex of
-- the normalized code (uppercase, no spaces).
create or replace function public.hook_require_invite_code(event jsonb)
returns jsonb
language plpgsql
as $$
declare
  v_code text := upper(regexp_replace(
    coalesce(event -> 'user' -> 'user_metadata' ->> 'invite_code', ''),
    '\s', '', 'g'));
  v_hash text;
  v_invite public.gymus_invites%rowtype;
begin
  if v_code = '' then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'An invite code is required to create an account.'));
  end if;

  v_hash := encode(sha256(convert_to(v_code, 'UTF8')), 'hex');

  select * into v_invite
  from public.gymus_invites
  where code_hash = v_hash
    and used_by is null
    and (expires_at is null or expires_at > now())
  for update;

  if not found then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'That invite code is not valid or has already been used.'));
  end if;

  update public.gymus_invites
  set used_by = (event -> 'user' ->> 'id')::uuid,
      used_at = now()
  where id = v_invite.id;

  return '{}'::jsonb;
end;
$$;

grant execute on function public.hook_require_invite_code to supabase_auth_admin;
revoke execute on function public.hook_require_invite_code from authenticated, anon, public;

-- ── Seed: current user(s) become admins (run before opening sign-ups) ───────
insert into public.gymus_admins (user_id)
select id from auth.users
on conflict (user_id) do nothing;
