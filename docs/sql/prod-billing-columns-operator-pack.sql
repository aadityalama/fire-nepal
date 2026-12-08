-- =============================================================================
-- FIRE Nepal · revenue_events billing columns · operator pack (PR #126)
-- Copy ONE section at a time into Supabase SQL Editor.
-- Order: 1 preflight → 2 migration (dev/staging) → 3 post-verify
-- Production already applied — do NOT re-apply to production without need.
-- =============================================================================

-- >>>>>>>>>> SECTION 1: PREFLIGHT (read-only) <<<<<<<<<<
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
-- >>>>>>>>>> END SECTION 1 <<<<<<<<<<

-- >>>>>>>>>> SECTION 2: ATOMIC MIGRATION (ONE paste) <<<<<<<<<<
-- Additive membership billing / receipt columns on revenue_events.
-- Non-destructive: existing rows retained; amounts / membership SOT untouched.
--
-- Production (PR #126) was applied with this conservative historical backfill.
-- Safe to re-run: IF NOT EXISTS / DROP IF EXISTS / WHERE payment_status IS NULL
-- and WHERE receipt_number IS NULL — will not duplicate constraints, policies,
-- or re-stamp already-backfilled rows.
--
-- Run as ONE script (BEGIN…COMMIT). On any error Postgres rolls the whole
-- transaction back — no partial column/policy state.

begin;

-- ---------------------------------------------------------------------------
-- 1) Eight required billing columns (nullable / defaulted — safe for history)
-- ---------------------------------------------------------------------------
alter table public.revenue_events
add column if not exists receipt_number text;

alter table public.revenue_events
add column if not exists currency text;

alter table public.revenue_events
add column if not exists payment_status text;

alter table public.revenue_events
add column if not exists purchase_type text;

alter table public.revenue_events
add column if not exists period_start timestamptz;

alter table public.revenue_events
add column if not exists period_end timestamptz;

alter table public.revenue_events
add column if not exists original_amount_npr numeric(18, 2);

alter table public.revenue_events
add column if not exists discount_amount_npr numeric(18, 2);

-- Default for future inserts when currency omitted.
alter table public.revenue_events
alter column currency set default 'NPR';

-- Backfill currency only where null — never changes amount_npr.
update public.revenue_events
set currency = 'NPR'
where currency is null;

-- ---------------------------------------------------------------------------
-- 2) Status / purchase_type checks (idempotent recreate)
-- ---------------------------------------------------------------------------
alter table public.revenue_events drop constraint if exists revenue_events_payment_status_check;
alter table public.revenue_events
add constraint revenue_events_payment_status_check check (
  payment_status is null
  or payment_status in ('paid', 'pending', 'failed', 'cancelled', 'refunded')
);

alter table public.revenue_events drop constraint if exists revenue_events_purchase_type_check;
alter table public.revenue_events
add constraint revenue_events_purchase_type_check check (
  purchase_type is null
  or purchase_type in ('new_subscription', 'renewal', 'upgrade')
);

-- ---------------------------------------------------------------------------
-- 3) Receipt uniqueness (nulls allowed; only qualifying rows get receipts)
-- ---------------------------------------------------------------------------
create unique index if not exists revenue_events_receipt_number_unique
on public.revenue_events (receipt_number)
where receipt_number is not null;

-- ---------------------------------------------------------------------------
-- 4) RLS + grants — authenticated SELECT own only; service-role writes bypass
--    (admin APIs use service role and continue to bypass RLS)
-- ---------------------------------------------------------------------------
alter table public.revenue_events enable row level security;

-- Privilege required for the SELECT policy to take effect for authenticated.
grant select on table public.revenue_events to authenticated;

drop policy if exists revenue_events_select_own on public.revenue_events;
create policy revenue_events_select_own on public.revenue_events
for select to authenticated
using (auth.uid() = user_id);

-- Explicitly do NOT create insert/update/delete policies for authenticated.
-- Ordinary users cannot mutate payment amounts or statuses.
-- Revoke any accidental write grants on this ledger (idempotent / best-effort).
revoke insert, update, delete on table public.revenue_events from authenticated;
revoke all on table public.revenue_events from anon;

-- ---------------------------------------------------------------------------
-- 5) Conservative historical backfill (matches production apply)
--
-- Paid + receipt ONLY when ALL of:
--   event_type = 'membership_payment'
--   kind = 'subscription'
--   amount_npr > 0
--   payment_status IS NULL
--
-- Receipt numbers are generated only for these qualifying records.
-- Never invent purchase_type / period_* / original_amount_npr / discount_amount_npr.
-- Never mark unverified membership_requests as paid (they are not in this table).
-- ---------------------------------------------------------------------------
update public.revenue_events
set
  payment_status = 'paid',
  receipt_number = coalesce(
    receipt_number,
    'FN-RCP-' || upper(substr(replace(id::text, '-', ''), 1, 12))
  )
where event_type = 'membership_payment'
  and kind = 'subscription'
  and amount_npr > 0
  and payment_status is null;

notify pgrst, 'reload schema';

commit;
-- >>>>>>>>>> END SECTION 2 <<<<<<<<<<

-- >>>>>>>>>> SECTION 3: POST-VERIFY (read-only) <<<<<<<<<<
-- =============================================================================
-- POST-MIGRATION VERIFY — revenue_events billing columns (READ-ONLY)
-- Aligns with production PR #126 apply (conservative paid/receipt backfill).
-- Does not modify data, policies, or schema.
-- =============================================================================

-- 1) All eight billing columns present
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

-- 2) Column completeness (must be 8) + total column count
select
  (select count(*)::int
   from information_schema.columns
   where table_schema = 'public' and table_name = 'revenue_events') as total_columns,
  count(*)::int as billing_columns_present,
  case when count(*) = 8 then 'PASS' else 'FAIL' end as columns_verdict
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
  );

-- 3) Constraints + unique receipt index
select
  con.conname as constraint_name,
  pg_get_constraintdef(con.oid) as definition
from pg_constraint con
join pg_class c on c.oid = con.conrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'revenue_events'
  and con.conname in (
    'revenue_events_payment_status_check',
    'revenue_events_purchase_type_check'
  )
order by con.conname;

select
  i.relname as index_name,
  pg_get_indexdef(i.oid) as definition
from pg_class t
join pg_namespace n on n.oid = t.relnamespace
join pg_index ix on ix.indrelid = t.oid
join pg_class i on i.oid = ix.indexrelid
where n.nspname = 'public'
  and t.relname = 'revenue_events'
  and i.relname = 'revenue_events_receipt_number_unique';

-- 4) RLS + select-own only (no authenticated write policies)
select
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'revenue_events';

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
  pg_get_expr(pol.polqual, pol.polrelid) as using_expr
from pg_policy pol
join pg_class c on c.oid = pol.polrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'revenue_events'
order by pol.polname;

select
  count(*) filter (where pol.polname = 'revenue_events_select_own' and pol.polcmd = 'r') as select_own_policies,
  count(*) filter (where pol.polcmd in ('a', 'w', 'd', '*')) as write_or_all_policies,
  case
    when count(*) filter (where pol.polname = 'revenue_events_select_own' and pol.polcmd = 'r') = 1
     and count(*) filter (where pol.polcmd in ('a', 'w', 'd', '*')) = 0
      then 'PASS'
    else 'FAIL'
  end as rls_policy_verdict
from pg_policy pol
join pg_class c on c.oid = pol.polrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'revenue_events';

-- Table privileges (authenticated should have SELECT only)
select
  grantee,
  string_agg(privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name = 'revenue_events'
  and grantee in ('anon', 'authenticated', 'service_role')
group by grantee
order by grantee;

-- 5) Data preservation + conservative backfill integrity
select
  count(*)::bigint as total_rows,
  coalesce(sum(amount_npr), 0) as amount_npr_sum,
  count(*) filter (where currency = 'NPR')::bigint as rows_currency_npr,
  count(*) filter (where payment_status = 'paid')::bigint as paid_rows,
  count(*) filter (where receipt_number is not null)::bigint as rows_with_receipt,
  count(distinct receipt_number) filter (where receipt_number is not null)::bigint as unique_receipts,
  count(*) filter (
    where payment_status = 'paid' and coalesce(amount_npr, 0) <= 0
  )::bigint as invalid_paid_nonpositive,
  count(*) filter (
    where payment_status = 'paid'
      and receipt_number is null
  )::bigint as paid_missing_receipt,
  count(*) filter (
    where payment_status = 'paid'
      and not (
        event_type = 'membership_payment'
        and kind = 'subscription'
        and coalesce(amount_npr, 0) > 0
      )
  )::bigint as paid_outside_conservative_backfill
from public.revenue_events;

-- 6) Membership / request counts (unchanged by migration)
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

-- 7) Receipt uniqueness (duplicates must be 0)
select
  receipt_number,
  count(*)::bigint as dup_count
from public.revenue_events
where receipt_number is not null
group by receipt_number
having count(*) > 1;

-- 8) Final verdict
with cols as (
  select count(*)::int as n
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'revenue_events'
    and column_name in (
      'receipt_number', 'currency', 'payment_status', 'purchase_type',
      'period_start', 'period_end', 'original_amount_npr', 'discount_amount_npr'
    )
),
rls as (
  select
    count(*) filter (where pol.polname = 'revenue_events_select_own' and pol.polcmd = 'r') as select_own,
    count(*) filter (where pol.polcmd in ('a', 'w', 'd', '*')) as writes
  from pg_policy pol
  join pg_class c on c.oid = pol.polrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'revenue_events'
),
data as (
  select
    count(*) filter (where currency is null) as missing_currency,
    count(*) filter (
      where payment_status = 'paid' and coalesce(amount_npr, 0) <= 0
    ) as bad_paid,
    count(*) filter (
      where payment_status = 'paid' and receipt_number is null
    ) as paid_missing_receipt,
    count(*) filter (
      where receipt_number is not null
        and payment_status is distinct from 'paid'
    ) as receipt_without_paid
  from public.revenue_events
),
dups as (
  select count(*)::int as n
  from (
    select receipt_number
    from public.revenue_events
    where receipt_number is not null
    group by receipt_number
    having count(*) > 1
  ) x
)
select
  case
    when (select n from cols) <> 8 then 'FAIL: missing billing columns'
    when (select select_own from rls) <> 1 then 'FAIL: select-own policy missing'
    when (select writes from rls) <> 0 then 'FAIL: unexpected write RLS policy'
    when (select missing_currency from data) <> 0 then 'FAIL: null currency rows remain'
    when (select bad_paid from data) <> 0 then 'FAIL: paid status on non-positive amount'
    when (select paid_missing_receipt from data) <> 0 then 'FAIL: paid rows missing receipt_number'
    when (select receipt_without_paid from data) <> 0 then 'FAIL: receipt on non-paid row'
    when (select n from dups) <> 0 then 'FAIL: duplicate receipt_number values'
    else 'PASS: billing columns migration verified'
  end as post_migration_verdict;
-- >>>>>>>>>> END SECTION 3 <<<<<<<<<<
