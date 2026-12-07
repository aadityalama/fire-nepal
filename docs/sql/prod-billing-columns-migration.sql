-- Additive membership billing / receipt columns on revenue_events.
-- Non-destructive: existing rows retained; amounts / membership SOT untouched.
-- Do not apply to production without explicit approval.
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
-- 2) Status / purchase_type checks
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
-- 3) Receipt uniqueness (nulls allowed; deterministic FN-RCP-* backfill below)
-- ---------------------------------------------------------------------------
create unique index if not exists revenue_events_receipt_number_unique
on public.revenue_events (receipt_number)
where receipt_number is not null;

-- ---------------------------------------------------------------------------
-- 4) RLS — keep service-role writes; add authenticated SELECT own only
--    (admin APIs use service role and continue to bypass RLS)
-- ---------------------------------------------------------------------------
alter table public.revenue_events enable row level security;

drop policy if exists revenue_events_select_own on public.revenue_events;
create policy revenue_events_select_own on public.revenue_events
for select to authenticated
using (auth.uid() = user_id);

-- Explicitly do NOT create insert/update/delete policies for authenticated.
-- Ordinary users cannot mutate payment amounts or statuses.

-- ---------------------------------------------------------------------------
-- 5) Historical backfills (idempotent; never invent period / discount / purchase_type)
-- ---------------------------------------------------------------------------

-- Receipt numbers for existing ledger rows (stable from UUID).
update public.revenue_events
set receipt_number = 'FN-RCP-' || upper(substr(replace(id::text, '-', ''), 1, 12))
where receipt_number is null;

-- Paid: only positive-amount verified cash ledger rows.
-- Sources of truth already on revenue_events:
--   • event_type = membership_payment (admin-approved request ledger write)
--   • membership_request_id set / external_ref membership_request:* (linked request)
--   • kind in (subscription, one_time) with amount > 0 (recorded cash, e.g. admin renew with amount)
-- Never mark zero-amount complimentary adjustments as paid.
update public.revenue_events
set payment_status = 'paid'
where payment_status is null
  and coalesce(amount_npr, 0) > 0
  and (
    event_type = 'membership_payment'
    or membership_request_id is not null
    or coalesce(external_ref, '') like 'membership_request:%'
    or kind in ('subscription', 'one_time')
  );

-- Refunded: negative cash adjustments only.
update public.revenue_events
set payment_status = 'refunded'
where payment_status is null
  and coalesce(amount_npr, 0) < 0;

-- Leave payment_status NULL for zero-amount notes/adjustments (not paid transactions).
-- Leave purchase_type / period_* / original_amount_npr / discount_amount_npr NULL
-- for historical rows — do not invent subscription periods or discounts.

notify pgrst, 'reload schema';

commit;
