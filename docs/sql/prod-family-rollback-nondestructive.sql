-- FIRE Nepal — NON-DESTRUCTIVE rollback of Family Household feature (+ optional protect)
--
-- DATA LOSS SCOPE (explicit):
--   * DROPS all rows in family_* tables (households, members, invitations,
--     reminder shares, notifications, deliveries, ping batches).
--   * That family workspace data CANNOT be recovered unless you restore from backup.
--   * Does NOT delete auth.users, user_profiles, profiles, scheduled_reminders,
--     membership_payment_requests, or other FIRE modules.
--   * Does NOT remove membership_suspended_at / membership_archived_at columns
--     (additive ensure migration stays — safe to keep).
--   * Membership protect triggers are KEPT by default (recommended).
--
-- Run only on intentional family-feature rollback (local restore or approved prod).

begin;

drop function if exists public.claim_family_ping_batch(uuid, uuid, text, integer, integer);
drop function if exists public.mark_family_notification_read(uuid);
drop function if exists public.leave_family_household(uuid);
drop function if exists public.accept_family_household_invitation(text);
drop function if exists public.create_family_household(text);
drop function if exists public.is_family_household_owner(uuid, uuid);
drop function if exists public.is_active_family_household_member(uuid, uuid);
drop function if exists public.user_has_active_elite_entitlement(uuid);
drop function if exists public.family_reminder_shares_protect_identity() cascade;
drop function if exists public.family_household_members_protect_privileges() cascade;

drop policy if exists "Members read explicitly shared reminders" on public.scheduled_reminders;

drop table if exists public.family_ping_batches cascade;
drop table if exists public.family_notification_deliveries cascade;
drop table if exists public.family_notifications cascade;
drop table if exists public.family_reminder_shares cascade;
drop table if exists public.family_household_invitations cascade;
drop table if exists public.family_household_members cascade;
drop table if exists public.family_households cascade;

commit;

notify pgrst, 'reload schema';

-- OPTIONAL: remove membership write protect only if it blocks a legitimate workflow.
-- Restores prior self-grant risk for authenticated clients — avoid unless necessary.
-- drop trigger if exists user_profiles_protect_membership_columns on public.user_profiles;
-- drop trigger if exists profiles_protect_plan_columns on public.profiles;
--
-- OPTIONAL: drop access-flag columns (NOT recommended — MembershipService expects them):
-- alter table public.user_profiles drop column if exists membership_suspended_at;
-- alter table public.user_profiles drop column if exists membership_archived_at;
