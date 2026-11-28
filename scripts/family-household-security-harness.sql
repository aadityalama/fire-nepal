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
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated');
$$;

create table if not exists auth.users (
  id uuid primary key,
  email text not null
);

create table if not exists public.user_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  membership_plan text not null default 'free',
  membership_expiry timestamptz,
  membership_suspended_at timestamptz,
  membership_archived_at timestamptz
);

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
grant select on auth.users to authenticated, service_role;
