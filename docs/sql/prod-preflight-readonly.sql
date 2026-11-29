-- FIRE Nepal staged PREFLIGHT. Read-only: no temp tables, no DDL, no DML.
-- Run inside `begin read only;` or any read-only session.
-- psql variables:
--   fire_nepal_stage       before_00 | after_00 | before_02
--   fire_nepal_expected_db database name that must match current_database()
-- A genuine BLOCKER raises PREFLIGHT_BLOCKER and makes psql exit non-zero.
-- Missing membership_suspended_at / membership_archived_at are expected only
-- at stage before_00. They are blockers after Migration 00.

-- Placeholders are replaced by scripts/firenepal-restore-apply-and-test.sh.
-- psql does not interpolate variables inside dollar-quoted DO blocks.
--   __FIRE_NEPAL_STAGE__     before_00 | after_00 | before_02
--   __FIRE_NEPAL_DB__        firenepal_restore or firenepal_sec_*

do $preflight$
declare
  v_stage text := '__FIRE_NEPAL_STAGE__';
  v_expected_db text := '__FIRE_NEPAL_DB__';
  v_blockers integer := 0;
  v_warnings integer := 0;
  v_passes integer := 0;
  v_sev text;
  v_detail text;
  v_type text;
  v_found integer;
  v_enabled "char";
  r record;
begin
  if v_stage not in ('before_00', 'after_00', 'before_02') then
    raise exception 'PREFLIGHT_BLOCKER unknown stage %', v_stage;
  end if;

  if current_database() = 'postgres' or current_database() is distinct from v_expected_db then
    v_sev := 'BLOCKER';
    v_detail := format('database is %s; expected %s; postgres is refused', current_database(), v_expected_db);
  else
    v_sev := 'PASS';
    v_detail := format('database=%s user=%s version=%s', current_database(), current_user, current_setting('server_version'));
  end if;
  if v_sev = 'BLOCKER' then v_blockers := v_blockers + 1; else v_passes := v_passes + 1; end if;
  raise notice 'PREFLIGHT % | % | %', 'database_identity', v_sev, v_detail;

  select count(*) into v_found
  from pg_roles
  where rolname in ('anon', 'authenticated', 'service_role');
  if v_found = 3 then
    v_sev := 'PASS';
    v_detail := 'anon, authenticated, service_role present';
    v_passes := v_passes + 1;
  else
    v_sev := 'BLOCKER';
    v_detail := 'missing anon, authenticated, or service_role';
    v_blockers := v_blockers + 1;
  end if;
  raise notice 'PREFLIGHT % | % | %', 'roles', v_sev, v_detail;

  foreach v_detail in array ARRAY['public.user_profiles', 'public.profiles', 'public.scheduled_reminders']
  loop
    if to_regclass(v_detail) is null then
      v_sev := 'BLOCKER';
      v_blockers := v_blockers + 1;
    else
      v_sev := 'PASS';
      v_passes := v_passes + 1;
    end if;
    raise notice 'PREFLIGHT % | % | %', 'table_' || v_detail, v_sev, v_detail;
  end loop;

  for r in
    select *
    from (values
      ('user_profiles', 'id', 'uuid', false),
      ('user_profiles', 'membership_plan', 'text', false),
      ('user_profiles', 'membership_start', 'timestamp with time zone', false),
      ('user_profiles', 'membership_expiry', 'timestamp with time zone', false),
      ('user_profiles', 'membership_suspended_at', 'timestamp with time zone', true),
      ('user_profiles', 'membership_archived_at', 'timestamp with time zone', true),
      ('profiles', 'id', 'uuid', false),
      ('profiles', 'plan_type', 'text', false),
      ('profiles', 'membership_activated_at', 'timestamp with time zone', false),
      ('profiles', 'expires_at', 'timestamp with time zone', false),
      ('profiles', 'suspended_at', 'timestamp with time zone', false),
      ('profiles', 'archived_at', 'timestamp with time zone', false),
      ('scheduled_reminders', 'id', 'uuid', false),
      ('scheduled_reminders', 'user_id', 'uuid', false),
      ('scheduled_reminders', 'title', 'text', false),
      ('scheduled_reminders', 'due_date', 'date', false),
      ('scheduled_reminders', 'shared_with_family', 'boolean', false),
      ('scheduled_reminders', 'is_completed', 'boolean', false),
      ('scheduled_reminders', 'is_archived', 'boolean', false)
    ) as c(tbl, col, typ, access_flag)
  loop
    select data_type into v_type
    from information_schema.columns
    where table_schema = 'public' and table_name = r.tbl and column_name = r.col;

    if v_type is null and r.access_flag and v_stage = 'before_00' then
      v_sev := 'WARNING';
      v_detail := format('EXPECTED_MISSING %s.%s — Migration 00 adds it', r.tbl, r.col);
      v_warnings := v_warnings + 1;
    elsif v_type is null then
      v_sev := 'BLOCKER';
      v_detail := format('MISSING %s.%s', r.tbl, r.col);
      v_blockers := v_blockers + 1;
    elsif v_type is distinct from r.typ then
      v_sev := 'BLOCKER';
      v_detail := format('%s.%s type %s expected %s', r.tbl, r.col, v_type, r.typ);
      v_blockers := v_blockers + 1;
    else
      v_sev := 'PASS';
      v_detail := format('%s.%s %s', r.tbl, r.col, v_type);
      v_passes := v_passes + 1;
    end if;
    raise notice 'PREFLIGHT % | % | %', r.tbl || '.' || r.col, v_sev, v_detail;
  end loop;

  if to_regprocedure('auth.uid()') is null or to_regprocedure('auth.role()') is null then
    v_sev := 'BLOCKER';
    v_blockers := v_blockers + 1;
    v_detail := 'auth.uid or auth.role missing';
  else
    v_sev := 'PASS';
    v_passes := v_passes + 1;
    v_detail := 'auth.uid and auth.role present';
  end if;
  raise notice 'PREFLIGHT % | % | %', 'auth_helpers', v_sev, v_detail;

  select t.tgenabled into v_enabled
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'profiles'
    and t.tgname = 'profiles_sync_user_profiles_membership' and not t.tgisinternal;
  if v_enabled is null then
    v_sev := 'WARNING';
    v_warnings := v_warnings + 1;
    v_detail := 'profiles_sync_user_profiles_membership missing';
  elsif v_enabled = 'D' then
    v_sev := 'BLOCKER';
    v_blockers := v_blockers + 1;
    v_detail := 'profiles sync trigger is disabled';
  else
    v_sev := 'PASS';
    v_passes := v_passes + 1;
    v_detail := 'profiles sync trigger enabled';
  end if;
  raise notice 'PREFLIGHT % | % | %', 'sync_trigger', v_sev, v_detail;

  if v_stage = 'before_02' then
    select t.tgenabled into v_enabled
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'user_profiles'
      and t.tgname = 'user_profiles_protect_membership_columns' and not t.tgisinternal;
    if v_enabled is null or v_enabled = 'D' then
      v_sev := 'BLOCKER';
      v_blockers := v_blockers + 1;
      v_detail := 'user_profiles membership protect trigger missing or disabled';
    else
      v_sev := 'PASS';
      v_passes := v_passes + 1;
      v_detail := 'membership protect trigger enabled';
    end if;
    raise notice 'PREFLIGHT % | % | %', 'protect_trigger', v_sev, v_detail;

    if to_regprocedure('fire_nepal_private.statement_is_trusted(boolean)') is null then
      v_sev := 'BLOCKER';
      v_blockers := v_blockers + 1;
      v_detail := 'statement_is_trusted(boolean) missing';
    else
      v_sev := 'PASS';
      v_passes := v_passes + 1;
      v_detail := 'statement_is_trusted(boolean) present';
    end if;
    raise notice 'PREFLIGHT % | % | %', 'trusted_helper', v_sev, v_detail;

    if to_regprocedure('public.sync_user_profiles_membership_from_profiles()') is not null then
      v_sev := 'BLOCKER';
      v_blockers := v_blockers + 1;
      v_detail := 'public sync function is still exposed';
    else
      v_sev := 'PASS';
      v_passes := v_passes + 1;
      v_detail := 'public sync function is not present';
    end if;
    raise notice 'PREFLIGHT % | % | %', 'sync_not_public_rpc', v_sev, v_detail;
  end if;

  select count(*) into v_found
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'family_%';
  if v_stage = 'before_02' and v_found > 0 then
    v_sev := 'WARNING';
    v_warnings := v_warnings + 1;
    v_detail := format('%s family tables already exist; Migration 02 must stay idempotent', v_found);
  elsif v_found = 0 then
    v_sev := 'PASS';
    v_passes := v_passes + 1;
    v_detail := 'no family tables yet';
  else
    v_sev := 'WARNING';
    v_warnings := v_warnings + 1;
    v_detail := format('%s family tables already exist', v_found);
  end if;
  raise notice 'PREFLIGHT % | % | %', 'family_tables', v_sev, v_detail;

  if to_regclass('supabase_migrations.schema_migrations') is null then
    v_sev := 'WARNING';
    v_warnings := v_warnings + 1;
    v_detail := 'supabase_migrations.schema_migrations absent';
  else
    v_sev := 'PASS';
    v_passes := v_passes + 1;
    v_detail := 'migration history table present';
  end if;
  raise notice 'PREFLIGHT % | % | %', 'migration_history', v_sev, v_detail;

  raise notice 'PREFLIGHT summary | % | blockers=% warnings=% passes=%', v_stage, v_blockers, v_warnings, v_passes;
  if v_blockers > 0 then
    raise exception 'PREFLIGHT_BLOCKER stage=% blockers=%', v_stage, v_blockers;
  end if;
  raise notice 'PREFLIGHT_OK stage=%', v_stage;
end;
$preflight$;
