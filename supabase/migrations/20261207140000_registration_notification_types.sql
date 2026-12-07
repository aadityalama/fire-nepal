-- FIRE Nepal: extend registration outbox for independent admin + welcome emails.
-- Backward compatible: existing rows become notification_type = 'admin_new_member'.
-- Does not delete rows or resend previously delivered admin emails.
-- Does not backfill welcome emails for historical FIRE Nepal IDs.

alter table public.admin_new_user_emails
  add column if not exists notification_type text;

update public.admin_new_user_emails
set notification_type = 'admin_new_member'
where notification_type is null
   or btrim(notification_type) = '';

alter table public.admin_new_user_emails
  alter column notification_type set default 'admin_new_member';

alter table public.admin_new_user_emails
  alter column notification_type set not null;

alter table public.admin_new_user_emails
  drop constraint if exists admin_new_user_emails_notification_type_check;

alter table public.admin_new_user_emails
  add constraint admin_new_user_emails_notification_type_check
  check (notification_type in ('admin_new_member', 'user_welcome'));

-- Replace per-user uniqueness with per-(user, notification_type) uniqueness.
drop index if exists public.admin_new_user_emails_user_uidx;

create unique index if not exists admin_new_user_emails_user_type_uidx
  on public.admin_new_user_emails (user_id, notification_type);

-- Keep sent dedupe for admin_new_member (historical index may still exist).
create unique index if not exists admin_new_user_emails_admin_sent_dedup_idx
  on public.admin_new_user_emails (user_id)
where
  notification_type = 'admin_new_member'
  and delivery_status = 'sent';

create unique index if not exists admin_new_user_emails_welcome_sent_dedup_idx
  on public.admin_new_user_emails (user_id)
where
  notification_type = 'user_welcome'
  and delivery_status = 'sent';

comment on column public.admin_new_user_emails.notification_type is
  'Independent registration notification channel: admin_new_member | user_welcome.';

notify pgrst, 'reload schema';
