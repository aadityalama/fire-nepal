-- FIRE Nepal production POST-MIGRATION verification — READ ONLY
-- Run after BOTH migrations applied successfully (110000 then 120000).
-- Project: mnxxcewvgnohsavojdzu

-- A) Family tables (expect 7)
select table_name
from information_schema.tables
where table_schema = 'public' and table_name like 'family_%'
order by 1;

-- B) Protect + family triggers
select c.relname as table_name, t.tgname
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and not t.tgisinternal
  and t.tgname in (
    'user_profiles_protect_membership_columns',
    'profiles_protect_plan_columns',
    'profiles_sync_user_profiles_membership',
    'family_reminder_shares_protect_identity',
    'family_household_members_protect_privileges'
  )
order by 1,2;

-- C) Critical RPCs exist + execute grants
select p.proname,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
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
  )
order by 1;
-- Expect: create/accept/leave/mark/claim EXECUTE for authenticated = true
-- Expect: protect + sync EXECUTE for authenticated/anon = false

-- D) Shared-reminder SELECT policy present
select pol.polname, c.relname
from pg_policy pol
join pg_class c on c.oid = pol.polrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'scheduled_reminders'
  and pol.polname = 'Members read explicitly shared reminders';

-- E) No active shares yet (opt-in only)
select count(*) as active_shares
from public.family_reminder_shares
where revoked_at is null;
-- expect 0 immediately after migrate

-- F) Reload PostgREST schema cache after apply (safe)
notify pgrst, 'reload schema';

select 'post-migration verify complete' as status, now() as verified_at_utc;
