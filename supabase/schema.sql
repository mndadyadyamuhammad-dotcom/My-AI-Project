-- ============================================================================
-- Abumusa AI — Supabase schema
-- Run this once in Supabase Studio → SQL Editor → New query → Run.
-- It creates the tables, indexes, row-level security policies, the private
-- video storage bucket and a trigger that creates a profile for every signup.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------- profiles --
create table if not exists public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  email         text,
  display_name  text,
  role          text    not null default 'user' check (role in ('user', 'admin')),
  hourly_limit  integer not null default 3 check (hourly_limit between 0 and 100),
  is_blocked    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ------------------------------------------------------------- generations --
create table if not exists public.generations (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references auth.users (id) on delete set null,
  owner_key    text not null,
  prompt       text not null,
  duration     integer not null check (duration in (4, 6, 8)),
  aspect_ratio text not null default '16:9',
  status       text not null default 'queued'
                 check (status in ('queued', 'rendering', 'downloading', 'ready', 'failed')),
  model        text,
  operation    text,
  video_path   text,
  remote_uri   text,
  error        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists generations_owner_created_idx
  on public.generations (owner_key, created_at desc);
create index if not exists generations_user_created_idx
  on public.generations (user_id, created_at desc);
create index if not exists generations_created_idx
  on public.generations (created_at desc);
create index if not exists generations_status_idx
  on public.generations (status);

-- ------------------------------------------------------- row level security --
-- The Node server talks to Supabase with the service role key (which bypasses
-- RLS). These policies protect the tables if they are ever read with the anon
-- key from a browser.
alter table public.profiles    enable row level security;
alter table public.generations enable row level security;

drop policy if exists "profiles read own" on public.profiles;
create policy "profiles read own" on public.profiles
  for select using (auth.uid() = id);

drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "generations read own" on public.generations;
create policy "generations read own" on public.generations
  for select using (auth.uid() = user_id);

-- ------------------------------------------------------- profile on signup --
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, role, hourly_limit)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(coalesce(new.email, 'creator'), '@', 1)),
    'user',
    3
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ------------------------------------------------------------- video bucket --
insert into storage.buckets (id, name, public)
values ('abumusa-videos', 'abumusa-videos', false)
on conflict (id) do nothing;

-- ------------------------------------------------------------------- admin --
-- After you sign up, promote your own account (replace the email):
-- update public.profiles set role = 'admin' where email = 'you@example.com';
--
-- Alternatively set ADMIN_EMAILS=you@example.com in the server environment and
-- the account is promoted automatically on its next sign-in.
