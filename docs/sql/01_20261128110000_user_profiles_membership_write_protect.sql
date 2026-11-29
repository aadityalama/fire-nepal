-- FIRE Nepal: prevent authenticated clients from self-granting membership.
-- Coordinates with user_profiles SOT + profiles sync triggers (never demote).
-- Requires 20261128105000_user_profiles_membership_access_flags_ensure.sql first.
--
-- Bypass model (intentional — NOT client GUC):
--   Ordinary JWT roles `authenticated` / `anon` can NEVER write entitlement columns.
--   `service_role` / migration / null JWT (postgres) may write (MembershipService + sync).
--   Do NOT honor fire_nepal.membership_write from clients; that GUC is not a security gate.
--
-- Timestamp 20261128110000 runs before 20261128120000_family_household_reminders.sql.

-- ---------------------------------------------------------------------------
-- user_profiles: block membership column writes from ordinary sessions
-- ---------------------------------------------------------------------------
create or replace function public.user_profiles_protect_membership_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- JWT role gate only. Never read a session GUC for bypass (clients can set_config).
  if auth.role() is distinct from 'authenticated' and auth.role() is distinct from 'anon' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.membership_plan := 'free';
    new.membership_start := null;
    new.membership_expiry := null;
    new.membership_suspended_at := null;
    new.membership_archived_at := null;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.membership_plan is distinct from old.membership_plan
      or new.membership_start is distinct from old.membership_start
      or new.membership_expiry is distinct from old.membership_expiry
      or new.membership_suspended_at is distinct from old.membership_suspended_at
      or new.membership_archived_at is distinct from old.membership_archived_at then
      raise exception 'Membership entitlement fields are not user-writable'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists user_profiles_protect_membership_columns on public.user_profiles;
create trigger user_profiles_protect_membership_columns
  before insert or update on public.user_profiles
  for each row
  execute function public.user_profiles_protect_membership_columns();

revoke all on function public.user_profiles_protect_membership_columns() from public;

-- ---------------------------------------------------------------------------
-- profiles: block plan_type (and billing columns when present) from self-updates
-- ---------------------------------------------------------------------------
do $profiles_protect$
begin
  if to_regclass('public.profiles') is null then
    raise notice 'public.profiles missing — skip profiles plan protect trigger';
    return;
  end if;

  execute $fn$
    create or replace function public.profiles_protect_plan_columns()
    returns trigger
    language plpgsql
    security definer
    set search_path = public
    as $body$
    declare
      v_new jsonb;
      v_old jsonb;
    begin
      if auth.role() is distinct from 'authenticated' and auth.role() is distinct from 'anon' then
        return new;
      end if;

      v_new := to_jsonb(new);
      if tg_op = 'INSERT' then
        new.plan_type := 'free';
        return new;
      end if;

      v_old := to_jsonb(old);
      if new.plan_type is distinct from old.plan_type then
        raise exception 'profiles.plan_type is not user-writable' using errcode = '42501';
      end if;
      if (v_old ? 'membership_activated_at')
        and (v_new ->> 'membership_activated_at') is distinct from (v_old ->> 'membership_activated_at') then
        raise exception 'profiles.membership_activated_at is not user-writable' using errcode = '42501';
      end if;
      if (v_old ? 'expires_at')
        and (v_new ->> 'expires_at') is distinct from (v_old ->> 'expires_at') then
        raise exception 'profiles.expires_at is not user-writable' using errcode = '42501';
      end if;
      if (v_old ? 'suspended_at')
        and (v_new ->> 'suspended_at') is distinct from (v_old ->> 'suspended_at') then
        raise exception 'profiles.suspended_at is not user-writable' using errcode = '42501';
      end if;
      if (v_old ? 'archived_at')
        and (v_new ->> 'archived_at') is distinct from (v_old ->> 'archived_at') then
        raise exception 'profiles.archived_at is not user-writable' using errcode = '42501';
      end if;
      return new;
    end;
    $body$;
  $fn$;

  execute 'drop trigger if exists profiles_protect_plan_columns on public.profiles';
  execute $tr$
    create trigger profiles_protect_plan_columns
      before insert or update on public.profiles
      for each row
      execute function public.profiles_protect_plan_columns()
  $tr$;
  execute 'revoke all on function public.profiles_protect_plan_columns() from public';
end;
$profiles_protect$;

-- ---------------------------------------------------------------------------
-- Existing sync trigger: preserve never-demote; no client-usable GUC bypass.
-- SECURITY DEFINER + search_path=public. Writes succeed when JWT role is
-- service_role / null (admin MembershipService). Authenticated JWT cannot
-- change profiles entitlement columns (profiles_protect), so sync cannot
-- escalate plan via ordinary clients.
-- ---------------------------------------------------------------------------
do $sync$
begin
  if to_regprocedure('public.sync_user_profiles_membership_from_profiles()') is null
     and to_regclass('public.profiles') is null then
    return;
  end if;

  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'sync_user_profiles_membership_from_profiles'
  ) then
    execute $fn$
      create or replace function public.sync_user_profiles_membership_from_profiles()
      returns trigger
      language plpgsql
      security definer
      set search_path = public
      as $body$
      begin
        -- Never invent Free from empty/null plan_type. Explicit Free on profiles is
        -- ignored for plan — demotions must go through MembershipService.writeMembership.
        if new.plan_type is null or btrim(new.plan_type) = '' or new.plan_type = 'free' then
          update public.user_profiles
          set
            membership_suspended_at = new.suspended_at,
            membership_archived_at = new.archived_at,
            updated_at = now()
          where id = new.id;
          return new;
        end if;

        if new.plan_type not in ('premium', 'elite') then
          return new;
        end if;

        update public.user_profiles
        set
          membership_plan = new.plan_type,
          membership_start = coalesce(membership_start, new.membership_activated_at),
          membership_expiry = coalesce(new.expires_at, membership_expiry),
          membership_suspended_at = new.suspended_at,
          membership_archived_at = new.archived_at,
          updated_at = now()
        where id = new.id
          and (
            membership_plan is null
            or membership_plan = 'free'
            or membership_plan = new.plan_type
            or (membership_plan = 'premium' and new.plan_type = 'elite')
          );

        return new;
      end;
      $body$;
    $fn$;

    -- Trigger functions must NOT be callable as PostgREST RPCs.
    execute 'revoke all on function public.sync_user_profiles_membership_from_profiles() from public';
    execute 'revoke all on function public.sync_user_profiles_membership_from_profiles() from anon';
    execute 'revoke all on function public.sync_user_profiles_membership_from_profiles() from authenticated';
  end if;
end;
$sync$;

-- Defense in depth: never expose protect helpers as RPCs.
revoke all on function public.user_profiles_protect_membership_columns() from public;
revoke all on function public.user_profiles_protect_membership_columns() from anon;
revoke all on function public.user_profiles_protect_membership_columns() from authenticated;

do $revoke_profiles_protect$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'profiles_protect_plan_columns'
  ) then
    execute 'revoke all on function public.profiles_protect_plan_columns() from public';
    execute 'revoke all on function public.profiles_protect_plan_columns() from anon';
    execute 'revoke all on function public.profiles_protect_plan_columns() from authenticated';
  end if;
end;
$revoke_profiles_protect$;

comment on function public.user_profiles_protect_membership_columns() is
  'Blocks authenticated/anon JWT sessions from changing membership entitlement columns on user_profiles. Bypass is JWT role only (not GUC).';
