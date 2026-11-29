-- SAFE FEATURE ROLLBACK. Preserves every family row and every membership control.
-- Disables Family Household RPCs and shared-reminder reads.
-- Does not drop tables, reminders, profiles, or membership protection.
-- Re-enable with docs/sql/prod-family-reenable-feature.sql after review.
-- Not a data-destruction script.

update fire_nepal_private.feature_gates
set enabled = false,
    note = 'Disabled by safe feature rollback. Data retained.',
    updated_at = now()
where feature_key = 'family_household';

revoke all on function public.create_family_household(text) from public, anon, authenticated, service_role;
revoke all on function public.accept_family_household_invitation(text) from public, anon, authenticated, service_role;
revoke all on function public.leave_family_household(uuid) from public, anon, authenticated, service_role;
revoke all on function public.mark_family_notification_read(uuid) from public, anon, authenticated, service_role;
revoke all on function public.claim_family_ping_batch(uuid, uuid, text) from public, anon, authenticated, service_role;

drop policy if exists "Members read explicitly shared reminders" on public.scheduled_reminders;
