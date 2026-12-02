-- DESTRUCTIVE FAMILY ROLLBACK.
-- DATA LOSS: deletes every family household, member, invitation, share,
-- notification, delivery, and ping-batch row by dropping those tables.
-- Does not use CASCADE. Drops dependents in dependency order.
-- Does not drop scheduled_reminders, user_profiles, profiles, auth.users,
-- membership protection, or other FIRE Nepal modules.
-- Requires a verified backup and explicit approval. Do not run on production
-- without that approval. This script has no BEGIN/COMMIT so the caller can
-- wrap it in a transaction.

drop policy if exists "Members read explicitly shared reminders" on public.scheduled_reminders;
drop policy if exists family_households_select on public.family_households;
drop policy if exists family_household_members_select on public.family_household_members;
drop policy if exists family_household_invitations_select on public.family_household_invitations;
drop policy if exists family_reminder_shares_select on public.family_reminder_shares;
drop policy if exists family_notifications_select on public.family_notifications;
drop policy if exists family_notification_deliveries_select on public.family_notification_deliveries;
drop policy if exists family_ping_batches_select on public.family_ping_batches;

drop trigger if exists family_reminder_shares_protect_identity on public.family_reminder_shares;
drop trigger if exists family_household_members_protect_privileges on public.family_household_members;

drop function if exists public.claim_family_ping_batch(uuid, uuid, text);
drop function if exists public.claim_family_ping_batch(uuid, uuid, text, integer, integer);
drop function if exists public.mark_family_notification_read(uuid);
drop function if exists public.leave_family_household(uuid);
drop function if exists public.accept_family_household_invitation(text);
drop function if exists public.create_family_household(text);
drop function if exists public.is_family_household_owner(uuid, uuid);
drop function if exists public.is_active_family_household_member(uuid, uuid);
drop function if exists public.user_has_active_elite_entitlement(uuid);
drop function if exists fire_nepal_private.family_reminder_shares_protect_identity();
drop function if exists fire_nepal_private.family_household_members_protect_privileges();
drop function if exists fire_nepal_private.family_household_enabled();

drop table if exists public.family_notification_deliveries;
drop table if exists public.family_notifications;
drop table if exists public.family_ping_batches;
drop table if exists public.family_reminder_shares;
drop table if exists public.family_household_invitations;
drop table if exists public.family_household_members;
drop table if exists public.family_households;

drop table if exists fire_nepal_private.feature_gates;
