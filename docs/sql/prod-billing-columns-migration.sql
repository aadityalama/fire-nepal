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
