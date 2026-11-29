-- FIRE Nepal — NON-DESTRUCTIVE family feature rollback
-- Does NOT delete auth.users, user_profiles rows, reminders, or membership data.
-- Does NOT expose membership fields (protect triggers kept by default).
-- Only drops Family Reminders tables/RPCs introduced by 20261128120000.
-- Run only if you need to disable the family feature after a bad apply.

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

-- OPTIONAL (usually leave in place): remove membership write protect only if it
-- blocks a legitimate production workflow. Restores prior self-grant risk.
-- drop trigger if exists user_profiles_protect_membership_columns on public.user_profiles;
-- drop trigger if exists profiles_protect_plan_columns on public.profiles;
