-- Isolated local base schema for Family Reminders integration tests.
-- Assumes real local Supabase Auth (auth.users, auth.uid, roles already exist).
-- NOT for production.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;

grant usage on schema public to anon, authenticated, service_role;

create table if not exists public.user_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  membership_plan text not null default 'free',
  membership_start timestamptz,
  membership_expiry timestamptz,
  membership_suspended_at timestamptz,
  membership_archived_at timestamptz,
  full_name text,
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

-- Trigger: auto-create profile rows on signup (mirrors production onboarding dependency)
create or replace function public.handle_new_user_profiles()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_profiles (id, membership_plan)
  values (new.id, 'free')
  on conflict (id) do nothing;
  insert into public.profiles (id, plan_type)
  values (new.id, 'free')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profiles on auth.users;
create trigger on_auth_user_created_profiles
  after insert on auth.users
  for each row execute function public.handle_new_user_profiles();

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

alter table public.scheduled_reminders enable row level security;

drop policy if exists "Users read own scheduled reminders" on public.scheduled_reminders;
create policy "Users read own scheduled reminders"
  on public.scheduled_reminders for select using (auth.uid() = user_id);
drop policy if exists "Users insert own scheduled reminders" on public.scheduled_reminders;
create policy "Users insert own scheduled reminders"
  on public.scheduled_reminders for insert with check (auth.uid() = user_id);
drop policy if exists "Users update own scheduled reminders" on public.scheduled_reminders;
create policy "Users update own scheduled reminders"
  on public.scheduled_reminders for update using (auth.uid() = user_id);
drop policy if exists "Users delete own scheduled reminders" on public.scheduled_reminders;
create policy "Users delete own scheduled reminders"
  on public.scheduled_reminders for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.scheduled_reminders to authenticated, service_role;

-- Minimal membership payment requests for regression smoke
create table if not exists public.membership_payment_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  plan_type text not null default 'elite',
  status text not null default 'pending',
  amount_npr numeric(12, 2),
  created_at timestamptz not null default now()
);
alter table public.membership_payment_requests enable row level security;
drop policy if exists membership_payment_requests_self on public.membership_payment_requests;
create policy membership_payment_requests_self on public.membership_payment_requests for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update on public.membership_payment_requests to authenticated, service_role;
