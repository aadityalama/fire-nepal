-- Re-enable Family Household after docs/sql/prod-family-rollback-safe-feature.sql.
-- Does not recreate dropped tables. Use this only when the family tables still exist.

update fire_nepal_private.feature_gates
set enabled = true,
    note = 'Re-enabled after safe feature rollback.',
    updated_at = now()
where feature_key = 'family_household';

grant execute on function public.create_family_household(text) to authenticated, service_role;
revoke all on function public.accept_family_household_invitation(text) from public, anon, service_role;
grant execute on function public.accept_family_household_invitation(text) to authenticated;
revoke all on function public.leave_family_household(uuid) from public, anon, service_role;
grant execute on function public.leave_family_household(uuid) to authenticated;
revoke all on function public.mark_family_notification_read(uuid) from public, anon, service_role;
grant execute on function public.mark_family_notification_read(uuid) to authenticated;
revoke all on function public.claim_family_ping_batch(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_family_ping_batch(uuid, uuid, text) to service_role;

drop policy if exists "Members read explicitly shared reminders" on public.scheduled_reminders;
create policy "Members read explicitly shared reminders"
  on public.scheduled_reminders
  for select to authenticated
  using (
    exists (
      select 1
      from public.family_reminder_shares s
      join public.family_household_members m
        on m.household_id = s.household_id
       and m.user_id = auth.uid()
       and m.status = 'active'
       and m.can_view_shared = true
      where s.reminder_id = scheduled_reminders.id
        and s.revoked_at is null
        and s.shared_by = scheduled_reminders.user_id
    )
  );
