-- Additive membership billing / receipt columns on revenue_events.
-- Non-destructive: existing rows retained; new columns nullable or defaulted.
-- Do not apply to production without explicit approval.

-- Formal receipt number (unique when set). Historical rows may be backfilled
-- with deterministic FN-RCP-* values; the app also derives a stable fallback
-- from the ledger id when this column is null.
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

-- Defaults for currency on new inserts when omitted.
alter table public.revenue_events
alter column currency set default 'NPR';

update public.revenue_events
set currency = 'NPR'
where currency is null;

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

create unique index if not exists revenue_events_receipt_number_unique
on public.revenue_events (receipt_number)
where receipt_number is not null;

-- Defense in depth: authenticated users may read only their own ledger rows.
-- Writes remain service-role / admin only (no insert/update/delete policies).
alter table public.revenue_events enable row level security;

drop policy if exists revenue_events_select_own on public.revenue_events;
create policy revenue_events_select_own on public.revenue_events
for select to authenticated
using (auth.uid() = user_id);

-- Backfill receipt numbers for existing verified ledger rows (idempotent).
update public.revenue_events
set receipt_number = 'FN-RCP-' || upper(substr(replace(id::text, '-', ''), 1, 12))
where receipt_number is null;

-- Mark positive subscription cash as paid when status is unset.
update public.revenue_events
set payment_status = 'paid'
where payment_status is null
  and coalesce(amount_npr, 0) > 0
  and (
    event_type = 'membership_payment'
    or kind in ('subscription', 'one_time')
  );

-- Negative adjustments → refunded when status unset.
update public.revenue_events
set payment_status = 'refunded'
where payment_status is null
  and coalesce(amount_npr, 0) < 0;

notify pgrst, 'reload schema';
