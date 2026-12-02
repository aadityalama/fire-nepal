-- FIRE Nepal: prevent untrusted sessions from writing membership lifecycle fields.
-- Requires 20261128105000_user_profiles_membership_access_flags_ensure.sql first.
-- Timestamp 20261128110000 runs before 20261128120000_family_household_reminders.sql.
--
-- Trust model (fail closed):
--   * End-user JWTs anon / authenticated can never change lifecycle fields.
--   * A null JWT is trusted only for database roles postgres, supabase_admin,
--     supabase_auth_admin, or service_role. Unexpected roles and unexpected JWT
--     role strings are denied.
--   * service_role is trusted only when the JWT role is service_role or absent.
--   * Custom GUCs are not authorization. fire_nepal.membership_write is ignored.
--   * SECURITY DEFINER helpers live in fire_nepal_private (not a PostgREST schema).
--     Trigger execution still needs EXECUTE for the invoking role.
--
-- Canonical membership remains public.user_profiles. profiles is a legacy mirror.
-- Untrusted profile edits do not write user_profiles. Trusted profile writes,
-- including explicit downgrades, renewals, suspension, and archive changes, do.

do $guard$
begin
  if to_regclass('public.user_profiles') is null then
    raise exception 'public.user_profiles is missing';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_profiles'
      and column_name = 'membership_suspended_at'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_profiles'
      and column_name = 'membership_archived_at'
  ) then
    raise exception 'Apply 20261128105000 before membership write protection';
  end if;
end;
$guard$;

create schema if not exists fire_nepal_private;
revoke all on schema fire_nepal_private from public;
grant usage on schema fire_nepal_private to authenticated, service_role;

-- p_allow_owner_definer is false for membership writes.
-- Authenticated JWTs stay untrusted even inside a security-definer caller.
create or replace function fire_nepal_private.statement_is_trusted(p_allow_owner_definer boolean)
returns boolean
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $$
declare
  v_jwt text := nullif(btrim(coalesce(auth.role(), '')), '');
  v_db name := current_user;
begin
  if v_db in ('anon', 'authenticated', 'authenticator') then
    return false;
  end if;
  if v_jwt in ('anon', 'authenticated') then
    -- Member RPCs are security definer and run as their owner. End users cannot
    -- assume that owner role. Membership writes do not use this exception.
    if p_allow_owner_definer and (
      v_db in ('postgres', 'supabase_admin', 'supabase_auth_admin')
      or v_db in (
        select r.rolname
        from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
        join pg_catalog.pg_roles r on r.oid = p.proowner
        where n.nspname = 'public'
          and p.proname in (
            'create_family_household',
            'accept_family_household_invitation',
            'leave_family_household'
          )
          -- Identity args may be "text" or "p_name text" depending on create syntax.
          and pg_catalog.pg_get_function_identity_arguments(p.oid) in (
            'text',
            'p_name text',
            'p_token_hash text',
            'p_household_id uuid',
            'uuid'
          )
      )
    ) then
      return true;
    end if;
    return false;
  end if;
  if v_jwt is not null and v_jwt is distinct from 'service_role' then
    return false;
  end if;
  if v_db in ('service_role', 'postgres', 'supabase_admin', 'supabase_auth_admin')
     and (v_jwt is null or v_jwt = 'service_role') then
    return true;
  end if;
  return false;
end;
$$;

revoke all on function fire_nepal_private.statement_is_trusted(boolean) from public;
revoke all on function fire_nepal_private.statement_is_trusted(boolean) from anon;
grant execute on function fire_nepal_private.statement_is_trusted(boolean) to authenticated, service_role;

create or replace function fire_nepal_private.user_profiles_protect_membership_columns()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if tg_name is null then
    raise exception 'direct calls are not allowed' using errcode = '42501';
  end if;
  if fire_nepal_private.statement_is_trusted(false) then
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

revoke all on function fire_nepal_private.user_profiles_protect_membership_columns() from public, anon;
grant execute on function fire_nepal_private.user_profiles_protect_membership_columns() to authenticated, service_role;

drop trigger if exists user_profiles_protect_membership_columns on public.user_profiles;
drop function if exists public.user_profiles_protect_membership_columns();
create trigger user_profiles_protect_membership_columns
  before insert or update on public.user_profiles
  for each row
  execute function fire_nepal_private.user_profiles_protect_membership_columns();

do $profiles_protect$
begin
  if to_regclass('public.profiles') is null then
    raise notice 'public.profiles missing — skip profiles plan protect trigger';
    return;
  end if;

  execute $fn$
    create or replace function fire_nepal_private.profiles_protect_plan_columns()
    returns trigger
    language plpgsql
    security invoker
    set search_path = pg_catalog, public
    as $body$
    begin
      if tg_name is null then
        raise exception 'direct calls are not allowed' using errcode = '42501';
      end if;
      if fire_nepal_private.statement_is_trusted(false) then
        return new;
      end if;

      if tg_op = 'INSERT' then
        new.plan_type := 'free';
        new.membership_activated_at := null;
        new.expires_at := null;
        new.suspended_at := null;
        new.archived_at := null;
        return new;
      end if;

      if tg_op = 'UPDATE' then
        if new.plan_type is distinct from old.plan_type
          or new.membership_activated_at is distinct from old.membership_activated_at
          or new.expires_at is distinct from old.expires_at
          or new.suspended_at is distinct from old.suspended_at
          or new.archived_at is distinct from old.archived_at then
          raise exception 'profiles membership lifecycle fields are not user-writable'
            using errcode = '42501';
        end if;
      end if;
      return new;
    end;
    $body$;
  $fn$;

  execute 'revoke all on function fire_nepal_private.profiles_protect_plan_columns() from public, anon';
  execute 'grant execute on function fire_nepal_private.profiles_protect_plan_columns() to authenticated, service_role';
  execute 'drop trigger if exists profiles_protect_plan_columns on public.profiles';
  execute 'drop function if exists public.profiles_protect_plan_columns()';
  execute $tr$
    create trigger profiles_protect_plan_columns
      before insert or update on public.profiles
      for each row
      execute function fire_nepal_private.profiles_protect_plan_columns()
  $tr$;
end;
$profiles_protect$;

-- Retarget the legacy sync trigger. Untrusted callers no longer touch canonical
-- membership. Trusted callers may upgrade, downgrade, renew, suspend, and restore.
do $sync$
begin
  if to_regclass('public.profiles') is null then
    return;
  end if;

  execute $fn$
    create or replace function fire_nepal_private.sync_user_profiles_membership_from_profiles()
    returns trigger
    language plpgsql
    security invoker
    set search_path = pg_catalog, public
    as $body$
    begin
      if tg_name is null then
        raise exception 'direct calls are not allowed' using errcode = '42501';
      end if;
      -- Ordinary profile edits must not change entitlements or fail the update.
      if not fire_nepal_private.statement_is_trusted(false) then
        return new;
      end if;

      -- Blank plan_type is not an authorized downgrade. Do not invent Free.
      if new.plan_type is null or btrim(new.plan_type) = '' then
        update public.user_profiles
        set
          membership_suspended_at = new.suspended_at,
          membership_archived_at = new.archived_at
        where id = new.id;
        return new;
      end if;

      if new.plan_type not in ('free', 'premium', 'elite') then
        return new;
      end if;

      -- Explicit free/premium/elite from a trusted writer is authoritative,
      -- including downgrades. Stale legacy rows cannot take this branch unless
      -- the writer is trusted.
      update public.user_profiles
      set
        membership_plan = new.plan_type,
        membership_start = coalesce(new.membership_activated_at, membership_start),
        membership_expiry = new.expires_at,
        membership_suspended_at = new.suspended_at,
        membership_archived_at = new.archived_at
      where id = new.id;
      return new;
    end;
    $body$;
  $fn$;

  execute 'revoke all on function fire_nepal_private.sync_user_profiles_membership_from_profiles() from public, anon, authenticated';
  execute 'grant execute on function fire_nepal_private.sync_user_profiles_membership_from_profiles() to service_role';
  -- The invoking role of a profiles UPDATE must be able to execute the trigger function.
  execute 'grant execute on function fire_nepal_private.sync_user_profiles_membership_from_profiles() to authenticated';

  execute 'drop trigger if exists profiles_sync_user_profiles_membership on public.profiles';
  execute 'drop function if exists public.sync_user_profiles_membership_from_profiles()';
  execute $tr$
    create trigger profiles_sync_user_profiles_membership
    after insert or update of plan_type, membership_activated_at, expires_at, suspended_at, archived_at
    on public.profiles
    for each row
    execute function fire_nepal_private.sync_user_profiles_membership_from_profiles()
  $tr$;
end;
$sync$;

comment on function fire_nepal_private.user_profiles_protect_membership_columns() is
  'Blocks untrusted sessions from changing user_profiles membership lifecycle columns. JWT role strings alone are not sufficient; unexpected roles fail closed. GUCs are ignored.';
comment on function fire_nepal_private.sync_user_profiles_membership_from_profiles() is
  'Trusted profile lifecycle writes mirror onto canonical user_profiles, including authorized downgrades. Untrusted profile edits do not change membership.';
