-- FIRE Nepal POST-MIGRATION verification — READ ONLY
-- After applying in order:
--   20261128105000_user_profiles_membership_access_flags_ensure.sql
--   20261128110000_user_profiles_membership_write_protect.sql
--   20261128120000_family_household_reminders.sql

create temporary table if not exists _post_results (
  check_id text primary key,
  severity text not null check (severity in ('PASS','WARNING','BLOCKER')),
  detail text not null
) on commit drop;

truncate _post_results;

-- A) Access-flag columns
insert into _post_results
select 'up_col_' || c.col,
  case when exists (
    select 1 from information_schema.columns x
    where x.table_schema='public' and x.table_name='user_profiles' and x.column_name=c.col
  ) then 'PASS' else 'BLOCKER' end,
  'user_profiles.' || c.col
from (values ('membership_suspended_at'),('membership_archived_at')) as c(col);

-- B) Protect triggers
insert into _post_results
select 'trig_' || t.tgname,
  'PASS',
  c.relname || '.' || t.tgname
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname='public' and not t.tgisinternal
  and t.tgname in (
    'user_profiles_protect_membership_columns',
    'profiles_protect_plan_columns',
    'profiles_sync_user_profiles_membership'
  );

insert into _post_results
select 'trig_user_profiles_protect',
  case when exists (
    select 1 from pg_trigger t
    join pg_class c on c.oid=t.tgrelid
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='user_profiles'
      and t.tgname='user_profiles_protect_membership_columns'
  ) then 'PASS' else 'BLOCKER' end,
  'user_profiles_protect_membership_columns';

-- C) Family tables (7)
insert into _post_results
select 'family_tables',
  case when count(*) = 7 then 'PASS' else 'BLOCKER' end,
  format('%s family_%% tables: %s', count(*), coalesce(string_agg(table_name, ', ' order by table_name), ''))
from information_schema.tables
where table_schema='public' and table_name like 'family_%';

-- D) RPC execute matrix
insert into _post_results
select 'rpc_' || p.proname,
  case
    when p.proname in (
      'user_profiles_protect_membership_columns',
      'profiles_protect_plan_columns',
      'sync_user_profiles_membership_from_profiles'
    ) then case when not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                 and not has_function_privilege('anon', p.oid, 'EXECUTE')
                 then 'PASS' else 'BLOCKER' end
    when p.proname in (
      'create_family_household',
      'accept_family_household_invitation',
      'leave_family_household',
      'mark_family_notification_read',
      'claim_family_ping_batch',
      'user_has_active_elite_entitlement'
    ) then case when has_function_privilege('authenticated', p.oid, 'EXECUTE')
                then 'PASS' else 'BLOCKER' end
    else 'WARNING'
  end,
  format('auth_exec=%s anon_exec=%s',
    has_function_privilege('authenticated', p.oid, 'EXECUTE'),
    has_function_privilege('anon', p.oid, 'EXECUTE'))
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname='public'
  and p.proname in (
    'create_family_household',
    'accept_family_household_invitation',
    'leave_family_household',
    'mark_family_notification_read',
    'claim_family_ping_batch',
    'user_has_active_elite_entitlement',
    'user_profiles_protect_membership_columns',
    'profiles_protect_plan_columns',
    'sync_user_profiles_membership_from_profiles'
  );

-- E) Shared reminder policy
insert into _post_results
select 'shared_reminder_policy',
  case when exists (
    select 1 from pg_policy pol
    join pg_class c on c.oid=pol.polrelid
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='scheduled_reminders'
      and pol.polname='Members read explicitly shared reminders'
  ) then 'PASS' else 'BLOCKER' end,
  'Members read explicitly shared reminders';

-- F) Active shares (opt-in)
insert into _post_results
select 'active_shares',
  'PASS',
  format('active family_reminder_shares=%s (0 expected right after first migrate)', count(*))
from public.family_reminder_shares
where revoked_at is null;

-- G) Reload PostgREST (safe)
notify pgrst, 'reload schema';

select check_id, severity, detail
from _post_results
order by case severity when 'BLOCKER' then 0 when 'WARNING' then 1 else 2 end, check_id;

select
  count(*) filter (where severity='BLOCKER') as blockers,
  count(*) filter (where severity='WARNING') as warnings,
  count(*) filter (where severity='PASS') as passes,
  case when count(*) filter (where severity='BLOCKER')=0 then 'VERIFY_OK' else 'VERIFY_FAILED' end as overall
from _post_results;
