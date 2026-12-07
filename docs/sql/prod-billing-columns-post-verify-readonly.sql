-- =============================================================================
-- POST-MIGRATION VERIFY — revenue_events billing columns (READ-ONLY)
-- Run AFTER the atomic migration commits successfully.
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

-- 2) Column completeness (must be 8)
select
  count(*)::int as billing_columns_present,
  case
    when count(*) = 8 then 'PASS'
    else 'FAIL'
  end as columns_verdict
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

-- 4) RLS still enabled + select-own only for authenticated (no write policies)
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

-- Must be exactly one SELECT policy named revenue_events_select_own; zero write policies.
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

-- 5) Data preservation + backfill integrity
select
  count(*)::bigint as total_rows,
  count(*) filter (where receipt_number is not null)::bigint as rows_with_receipt,
  count(*) filter (where currency = 'NPR')::bigint as rows_currency_npr,
  count(*) filter (where payment_status = 'paid')::bigint as paid_rows,
  count(*) filter (where payment_status = 'refunded')::bigint as refunded_rows,
  count(*) filter (where payment_status is null)::bigint as null_status_rows,
  count(*) filter (
    where payment_status = 'paid' and coalesce(amount_npr, 0) <= 0
  )::bigint as invalid_paid_nonpositive,
  count(*) filter (
    where payment_status = 'refunded' and coalesce(amount_npr, 0) >= 0
  )::bigint as invalid_refunded_nonnegative,
  count(*) filter (
    where payment_status = 'paid'
      and coalesce(amount_npr, 0) > 0
      and not (
        event_type = 'membership_payment'
        or membership_request_id is not null
        or coalesce(external_ref, '') like 'membership_request:%'
        or kind in ('subscription', 'one_time')
      )
  )::bigint as paid_without_verified_evidence,
  coalesce(sum(amount_npr), 0) as amount_npr_sum
from public.revenue_events;

-- 6) Membership / request counts unchanged vs preflight snapshot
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
    count(*) filter (where receipt_number is null) as missing_receipts,
    count(*) filter (where currency is null) as missing_currency,
    count(*) filter (
      where payment_status = 'paid' and coalesce(amount_npr, 0) <= 0
    ) as bad_paid,
    count(*) filter (
      where payment_status = 'refunded' and coalesce(amount_npr, 0) >= 0
    ) as bad_refunded,
    count(*) filter (
      where payment_status = 'paid'
        and coalesce(amount_npr, 0) > 0
        and not (
          event_type = 'membership_payment'
          or membership_request_id is not null
          or coalesce(external_ref, '') like 'membership_request:%'
          or kind in ('subscription', 'one_time')
        )
    ) as paid_no_evidence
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
    when (select missing_receipts from data) <> 0 then 'FAIL: null receipt_number rows remain'
    when (select missing_currency from data) <> 0 then 'FAIL: null currency rows remain'
    when (select bad_paid from data) <> 0 then 'FAIL: paid status on non-positive amount'
    when (select bad_refunded from data) <> 0 then 'FAIL: refunded status on non-negative amount'
    when (select paid_no_evidence from data) <> 0 then 'FAIL: paid without verified ledger evidence'
    when (select n from dups) <> 0 then 'FAIL: duplicate receipt_number values'
    else 'PASS: billing columns migration verified'
  end as post_migration_verdict;
