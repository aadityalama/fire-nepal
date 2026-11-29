-- FIRE Nepal production / restore PREFLIGHT — READ ONLY
-- Project: mnxxcewvgnohsavojdzu (or local firenepal_restore)
-- Never modifies objects or data. Never apply scripts/family-local-base-schema.sql.
--
-- Result classes:
--   PASS    — required condition satisfied
--   WARNING — non-blocking; review before apply
--   BLOCKER — must fix / apply prerequisite before migrations

create temporary table if not exists _preflight_results (
  check_id text primary key,
  severity text not null check (severity in ('PASS','WARNING','BLOCKER')),
  detail text not null
) on commit drop;

truncate _preflight_results;

-- 1) Session sanity
insert into _preflight_results
select 'session', 'PASS',
  format('db=%s user=%s pg=%s', current_database(), current_user, current_setting('server_version'));

-- 2) Roles
insert into _preflight_results
select 'roles',
  case when count(*) filter (where rolname in ('authenticated','service_role','anon')) = 3
       then 'PASS' else 'BLOCKER' end,
  format('found roles: %s', string_agg(rolname, ', ' order by rolname))
from pg_roles
where rolname in ('anon','authenticated','service_role','authenticator','postgres','supabase_admin');

-- 3) Dependency tables
insert into _preflight_results
select 'table_user_profiles',
  case when to_regclass('public.user_profiles') is null then 'BLOCKER' else 'PASS' end,
  coalesce(to_regclass('public.user_profiles')::text, 'MISSING public.user_profiles');

insert into _preflight_results
select 'table_profiles',
  case when to_regclass('public.profiles') is null then 'BLOCKER' else 'PASS' end,
  coalesce(to_regclass('public.profiles')::text, 'MISSING public.profiles');

insert into _preflight_results
select 'table_scheduled_reminders',
  case when to_regclass('public.scheduled_reminders') is null then 'BLOCKER' else 'PASS' end,
  coalesce(to_regclass('public.scheduled_reminders')::text, 'MISSING public.scheduled_reminders');

-- 4) Required user_profiles columns (explicit missing-column report)
insert into _preflight_results
select 'up_col_' || c.col,
  case when exists (
    select 1 from information_schema.columns x
    where x.table_schema = 'public' and x.table_name = 'user_profiles' and x.column_name = c.col
  ) then 'PASS' else 'BLOCKER' end,
  case when exists (
    select 1 from information_schema.columns x
    where x.table_schema = 'public' and x.table_name = 'user_profiles' and x.column_name = c.col
  ) then 'user_profiles.' || c.col || ' present'
       else 'MISSING required column user_profiles.' || c.col
            || case when c.col in ('membership_suspended_at','membership_archived_at')
                    then ' — apply 20261128105000_user_profiles_membership_access_flags_ensure.sql first'
                    else '' end
  end
from (values
  ('id'),
  ('membership_plan'),
  ('membership_start'),
  ('membership_expiry'),
  ('membership_suspended_at'),
  ('membership_archived_at')
) as c(col);

-- 5) Required profiles columns
insert into _preflight_results
select 'pr_col_' || c.col,
  case when exists (
    select 1 from information_schema.columns x
    where x.table_schema = 'public' and x.table_name = 'profiles' and x.column_name = c.col
  ) then 'PASS' else 'BLOCKER' end,
  case when exists (
    select 1 from information_schema.columns x
    where x.table_schema = 'public' and x.table_name = 'profiles' and x.column_name = c.col
  ) then 'profiles.' || c.col || ' present'
       else 'MISSING required column profiles.' || c.col end
from (values
  ('id'),
  ('plan_type'),
  ('membership_activated_at'),
  ('expires_at'),
  ('suspended_at'),
  ('archived_at')
) as c(col);

-- 6) scheduled_reminders columns used by family share / board
insert into _preflight_results
select 'sr_col_' || c.col,
  case when exists (
    select 1 from information_schema.columns x
    where x.table_schema = 'public' and x.table_name = 'scheduled_reminders' and x.column_name = c.col
  ) then 'PASS' else 'BLOCKER' end,
  case when exists (
    select 1 from information_schema.columns x
    where x.table_schema = 'public' and x.table_name = 'scheduled_reminders' and x.column_name = c.col
  ) then 'scheduled_reminders.' || c.col || ' present'
       else 'MISSING required column scheduled_reminders.' || c.col end
from (values
  ('id'),
  ('user_id'),
  ('title'),
  ('due_date'),
  ('shared_with_family'),
  ('is_completed'),
  ('is_archived')
) as c(col);

-- 7) auth helpers
insert into _preflight_results
select 'auth_uid',
  case when to_regprocedure('auth.uid()') is null then 'BLOCKER' else 'PASS' end,
  coalesce(to_regprocedure('auth.uid()')::text, 'MISSING auth.uid()');

insert into _preflight_results
select 'auth_role',
  case when to_regprocedure('auth.role()') is null then 'BLOCKER' else 'PASS' end,
  coalesce(to_regprocedure('auth.role()')::text, 'MISSING auth.role()');

-- 8) Existing sync trigger
insert into _preflight_results
select 'sync_trigger',
  case when exists (
    select 1 from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'profiles'
      and t.tgname = 'profiles_sync_user_profiles_membership'
      and not t.tgisinternal
  ) then 'PASS' else 'WARNING' end,
  case when exists (
    select 1 from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'profiles'
      and t.tgname = 'profiles_sync_user_profiles_membership'
      and not t.tgisinternal
  ) then 'profiles_sync_user_profiles_membership present'
       else 'profiles_sync_user_profiles_membership missing — 110000 will only rewrite if function exists' end;

-- 9) Family objects should be absent before first apply
insert into _preflight_results
select 'family_tables_absent',
  case when count(*) = 0 then 'PASS' else 'WARNING' end,
  case when count(*) = 0 then 'no family_% tables (first apply)'
       else format('%s family_% tables already exist — re-apply must be idempotent', count(*)) end
from information_schema.tables
where table_schema = 'public' and table_name like 'family_%';

insert into _preflight_results
select 'family_rpcs_absent',
  case when count(*) = 0 then 'PASS' else 'WARNING' end,
  case when count(*) = 0 then 'family RPCs absent (first apply)'
       else format('family RPCs present: %s', string_agg(proname, ', ' order by proname)) end
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'create_family_household',
    'accept_family_household_invitation',
    'claim_family_ping_batch',
    'user_has_active_elite_entitlement'
  );

-- 10) Migration history table (CONDITIONAL — never error if absent)
do $hist$
declare
  v_exists boolean;
  v_detail text;
begin
  select to_regclass('supabase_migrations.schema_migrations') is not null into v_exists;
  if not v_exists then
    insert into _preflight_results values (
      'migration_history',
      'WARNING',
      'supabase_migrations.schema_migrations absent — SQL Editor apply will not auto-record history'
    );
    return;
  end if;
  select coalesce(
    (select string_agg(version || ':' || coalesce(name, ''), ', ' order by version)
     from supabase_migrations.schema_migrations
     where version like '20261128%'
        or name ilike '%family%'
        or name ilike '%membership%access%'
        or name ilike '%membership_write%'),
    'no 20261128 / family / membership-access rows'
  ) into v_detail;
  insert into _preflight_results values ('migration_history', 'PASS', v_detail);
exception when others then
  insert into _preflight_results values (
    'migration_history',
    'WARNING',
    'migration history check skipped: ' || sqlerrm
  );
end;
$hist$;

-- 11) Backup reminder
insert into _preflight_results values (
  'backup_reminder',
  'WARNING',
  'Confirm Database Backups / PITR in Supabase Dashboard (or local restore snapshot) before apply'
);

-- Report
select check_id, severity, detail
from _preflight_results
order by
  case severity when 'BLOCKER' then 0 when 'WARNING' then 1 else 2 end,
  check_id;

select
  count(*) filter (where severity = 'BLOCKER') as blockers,
  count(*) filter (where severity = 'WARNING') as warnings,
  count(*) filter (where severity = 'PASS') as passes,
  case when count(*) filter (where severity = 'BLOCKER') = 0
       then 'READY_FOR_ORDERED_MIGRATE'
       else 'NOT_READY — resolve BLOCKERs first'
  end as overall
from _preflight_results;
