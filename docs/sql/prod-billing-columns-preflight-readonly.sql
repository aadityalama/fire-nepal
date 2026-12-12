-- =============================================================================
-- PREFLIGHT — revenue_events billing columns (READ-ONLY)
-- Paste into Supabase SQL Editor. Do NOT run the migration until this passes.
-- Expected when columns are absent: billing_columns_present = 0 rows.
-- =============================================================================

-- 1) Confirm you are on the intended project / database
select
  current_database() as database,
  current_user as db_user,
  current_setting('server_version') as pg_version,
  now() at time zone 'utc' as checked_at_utc;

-- 2) Confirm revenue_events exists and RLS is already on (legacy default)
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced,
  (select count(*)::bigint from public.revenue_events) as revenue_event_rows,
  (select count(*)::bigint from public.revenue_events where coalesce(amount_npr, 0) > 0) as positive_amount_rows,
  (select count(*)::bigint from public.revenue_events where coalesce(amount_npr, 0) < 0) as negative_amount_rows,
  (select count(*)::bigint from public.revenue_events where coalesce(amount_npr, 0) = 0) as zero_amount_rows,
  (select coalesce(sum(amount_npr), 0) from public.revenue_events) as amount_npr_sum
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'revenue_events';

-- 3) Existing columns on revenue_events (baseline schema check)
select
  column_name,
  data_type,
  is_nullable,
  column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'revenue_events'
order by ordinal_position;

-- 4) Required billing columns — expect 0 rows before migration
select
  column_name,
  data_type,
  is_nullable,
  column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'revenue_events'
  and column_name in (
    'receipt_number',
    'currency',
    'payment_status',
    'purchase_type',
    'period_start',
    'period_end',
    'original_amount_npr',
    'discount_amount_npr'
  )
order by column_name;

-- 5) Membership ledger prerequisite columns (must already exist)
select
  column_name
from information_schema.columns
where table_schema = 'public'
  and table_name = 'revenue_events'
  and column_name in (
    'id',
    'user_id',
    'amount_npr',
    'kind',
    'external_ref',
    'membership_request_id',
    'event_type',
    'plan_type',
    'payment_method'
  )
order by column_name;

-- 6) Existing RLS policies on revenue_events (service-role writes; usually none for auth)
select
  pol.polname as policy_name,
  case pol.polcmd
    when 'r' then 'SELECT'
    when 'a' then 'INSERT'
    when 'w' then 'UPDATE'
    when 'd' then 'DELETE'
    when '*' then 'ALL'
    else pol.polcmd::text
  end as command,
  pg_get_expr(pol.polqual, pol.polrelid) as using_expr,
  pg_get_expr(pol.polwithcheck, pol.polrelid) as with_check_expr
from pg_policy pol
join pg_class c on c.oid = pol.polrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'revenue_events'
order by pol.polname;

-- 7) Snapshot counts that must be unchanged after migration
select
  (select count(*)::bigint from public.revenue_events) as revenue_events_count,
  (select count(*)::bigint from public.membership_requests) as membership_requests_count,
  (select count(*)::bigint from public.membership_requests where status = 'approved') as approved_requests_count,
  (select count(*)::bigint from public.user_profiles) as user_profiles_count,
  (select count(*)::bigint
   from public.membership_requests mr
   where mr.status = 'approved'
     and not exists (
       select 1
       from public.revenue_events re
       where re.membership_request_id = mr.id
          or re.external_ref = 'membership_request:' || mr.id::text
     )
  ) as approved_without_ledger_count;

-- 8) Go / no-go summary
select
  case
    when to_regclass('public.revenue_events') is null
      then 'BLOCKER: revenue_events missing'
    when (
      select count(*)
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'revenue_events'
        and column_name in (
          'id', 'user_id', 'amount_npr', 'kind',
          'membership_request_id', 'event_type'
        )
    ) < 6
      then 'BLOCKER: membership ledger prerequisite columns missing'
    when (
      select count(*)
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'revenue_events'
        and column_name in (
          'receipt_number', 'currency', 'payment_status', 'purchase_type',
          'period_start', 'period_end', 'original_amount_npr', 'discount_amount_npr'
        )
    ) = 8
      then 'SKIP: all eight billing columns already present — do not re-apply unless repairing'
    when (
      select count(*)
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'revenue_events'
        and column_name in (
          'receipt_number', 'currency', 'payment_status', 'purchase_type',
          'period_start', 'period_end', 'original_amount_npr', 'discount_amount_npr'
        )
    ) between 1 and 7
      then 'BLOCKER: partial billing columns present — inspect before applying'
    else 'READY: zero billing columns present — safe to apply atomic migration'
  end as preflight_verdict;
