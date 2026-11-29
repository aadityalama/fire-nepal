-- FIRE Nepal production PREFLIGHT — READ ONLY
-- Project: mnxxcewvgnohsavojdzu
-- Run in Supabase SQL Editor BEFORE applying family migrations.
-- Do NOT paste scripts/family-local-base-schema.sql here.

-- 1) Project / roles sanity
select current_database() as db,
       current_user as db_user,
       current_setting('server_version') as pg_version;

select rolname, rolsuper, rolbypassrls
from pg_roles
where rolname in ('anon','authenticated','service_role','authenticator','postgres','supabase_admin')
order by 1;

-- 2) Required dependency tables (must all exist)
select c.relname as table_name,
       c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
  and c.relname in ('user_profiles','profiles','scheduled_reminders','membership_payment_requests')
order by 1;
-- expect: user_profiles, profiles, scheduled_reminders present (membership_payment_requests optional for family SQL)

-- 3) Required columns for membership protect + Elite gate
select table_name, column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'user_profiles' and column_name in (
      'id','membership_plan','membership_start','membership_expiry',
      'membership_suspended_at','membership_archived_at'
    ))
    or (table_name = 'profiles' and column_name in (
      'id','plan_type','membership_activated_at','expires_at','suspended_at','archived_at'
    ))
    or (table_name = 'scheduled_reminders' and column_name in (
      'id','user_id','title','due_date','shared_with_family','is_completed','is_archived'
    ))
  )
order by table_name, column_name;

-- 4) Existing membership sync / protect triggers (before apply)
select tgname, relname as table_name, tgenabled
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and not t.tgisinternal
  and c.relname in ('user_profiles','profiles')
  and (
    tgname ilike '%membership%'
    or tgname ilike '%protect%'
    or tgname ilike '%plan%'
  )
order by relname, tgname;

-- Expect existing: profiles_sync_user_profiles_membership
-- Expect NOT YET: user_profiles_protect_membership_columns, profiles_protect_plan_columns

-- 5) Migration history (if CLI history table exists)
select version, name
from supabase_migrations.schema_migrations
where version like '20261128%'
   or name ilike '%family%'
   or name ilike '%membership_write%'
order by version;
-- If table missing, ignore. SQL Editor apply will not auto-insert unless you record it.

-- 6) Family objects must be ABSENT before first apply
select table_name
from information_schema.tables
where table_schema = 'public'
  and table_name like 'family_%'
order by 1;
-- expect: 0 rows

select p.proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'create_family_household',
    'accept_family_household_invitation',
    'claim_family_ping_batch',
    'user_has_active_elite_entitlement'
  )
order by 1;
-- expect: 0 rows on first apply

-- 7) auth helpers used by RLS
select n.nspname, p.proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where (n.nspname, p.proname) in (('auth','uid'),('auth','role'))
order by 1,2;

-- 8) Backup reminder (manual Dashboard check — SQL cannot prove PITR)
-- Supabase Dashboard → Project Settings → Database → Backups
-- Confirm a recent backup / PITR window exists before apply.
select now() as preflight_ran_at_utc,
       'Confirm Database Backups in Dashboard before apply' as operator_action;
