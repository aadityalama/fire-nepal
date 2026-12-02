-- Disposable schema stubs for isolated family household security tests.
-- Not for production. Mimics the Supabase auth + membership + reminders surface area.

create schema if not exists auth;
create schema if not exists extensions;

create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;

do $$ begin
  create role authenticated nologin;
exception when duplicate_object then null;
end $$;
do $$ begin
  create role anon nologin;
exception when duplicate_object then null;
end $$;
do $$ begin
  create role service_role nologin bypassrls;
exception when duplicate_object then null;
end $$;

grant usage on schema public to authenticated, anon, service_role;
grant usage on schema auth to authenticated, anon, service_role;
grant usage on schema extensions to authenticated, anon, service_role;

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create or replace function auth.role()
returns text
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.role', true), '');
$$;

create table if not exists auth.users (
  id uuid primary key,
  email text not null,
  email_confirmed_at timestamptz
);

create table if not exists public.user_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  membership_plan text not null default 'free',
  membership_start timestamptz,
  membership_expiry timestamptz,
  membership_suspended_at timestamptz,
  membership_archived_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  plan_type text not null default 'free' check (plan_type in ('free', 'premium', 'elite')),
  membership_activated_at timestamptz,
  expires_at timestamptz,
  suspended_at timestamptz,
  archived_at timestamptz,
  last_active_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_profiles enable row level security;
alter table public.profiles enable row level security;
drop policy if exists user_profiles_self on public.user_profiles;
create policy user_profiles_self on public.user_profiles for all
  using (auth.uid() = id) with check (auth.uid() = id);
drop policy if exists profiles_select_own on public.profiles;
drop policy if exists profiles_insert_own on public.profiles;
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_select_own on public.profiles for select using (auth.uid() = id);
create policy profiles_insert_own on public.profiles for insert with check (auth.uid() = id);
create policy profiles_update_own on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);
grant select, insert, update on public.user_profiles to authenticated, service_role;
grant select, insert, update on public.profiles to authenticated, service_role;

create table if not exists public.scheduled_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  amount numeric(18, 2),
  due_date date not null default current_date,
  due_time text not null default '09:00',
  timezone text not null default 'Asia/Kathmandu',
  email text not null default 'x@example.com',
  repeat_frequency text not null default 'monthly',
  shared_with_family boolean not null default false,
  is_completed boolean not null default false,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

grant select on public.user_profiles to authenticated, service_role;
grant select, insert, update on public.scheduled_reminders to authenticated, service_role;
grant select, insert, update on auth.users to authenticated, service_role;
-- Disposable harness only: allow SET ROLE for JWT simulation
do $$ begin
  grant authenticated to family_test;
  grant anon to family_test;
  grant service_role to family_test;
exception when undefined_object then null;
end $$;
