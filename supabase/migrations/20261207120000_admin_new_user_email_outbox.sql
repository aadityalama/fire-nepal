-- FIRE Nepal: durable admin new-user registration email outbox.
-- Extends admin_new_user_emails with pending state, retries, and idempotency keys.
-- Does not backfill historical notifications for existing users.

-- Keep one row per user before adding a unique (user_id) constraint.
-- Prefer sent > skipped > failed > pending, then newest created_at.
with ranked as (
  select
    id,
    row_number() over (
      partition by user_id
      order by
        case delivery_status
          when 'sent' then 0
          when 'skipped' then 1
          when 'failed' then 2
          else 3
        end,
        created_at desc nulls last,
        id desc
    ) as rn
  from public.admin_new_user_emails
)
delete from public.admin_new_user_emails t
using ranked r
where t.id = r.id
  and r.rn > 1;

alter table public.admin_new_user_emails
  drop constraint if exists admin_new_user_emails_delivery_status_check;

alter table public.admin_new_user_emails
  add constraint admin_new_user_emails_delivery_status_check
  check (delivery_status in ('pending', 'sent', 'failed', 'skipped'));

alter table public.admin_new_user_emails
  add column if not exists idempotency_key text;

alter table public.admin_new_user_emails
  add column if not exists attempt_count integer not null default 0;

alter table public.admin_new_user_emails
  add column if not exists max_attempts integer not null default 5;

alter table public.admin_new_user_emails
  add column if not exists next_retry_at timestamptz;

alter table public.admin_new_user_emails
  add column if not exists last_attempt_at timestamptz;

alter table public.admin_new_user_emails
  add column if not exists fire_nepal_id text;

alter table public.admin_new_user_emails
  add column if not exists registration_method text;

alter table public.admin_new_user_emails
  add column if not exists updated_at timestamptz not null default now();

-- One logical registration notification row per auth user (concurrent-safe claim).
create unique index if not exists admin_new_user_emails_user_uidx
  on public.admin_new_user_emails (user_id);

-- Resend + app-level idempotency (stable per user).
create unique index if not exists admin_new_user_emails_idempotency_uidx
  on public.admin_new_user_emails (idempotency_key)
where
  idempotency_key is not null;

-- Cron retry scanner: pending/failed rows ready for another attempt.
create index if not exists admin_new_user_emails_retry_idx
  on public.admin_new_user_emails (next_retry_at, delivery_status)
where
  delivery_status in ('pending', 'failed');

comment on table public.admin_new_user_emails is
  'Durable outbox for admin emails after a new FIRE Nepal user registers (pending/sent/failed/skipped); service role only.';

comment on column public.admin_new_user_emails.idempotency_key is
  'Stable key admin-new-user:{user_id} used for DB uniqueness and Resend Idempotency-Key.';

comment on column public.admin_new_user_emails.attempt_count is
  'Number of delivery attempts; bounded by max_attempts.';

notify pgrst, 'reload schema';
