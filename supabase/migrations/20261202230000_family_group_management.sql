begin;

create or replace function public.rename_family_household(
  p_household_id uuid,
  p_name text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.role() is distinct from 'authenticated'
    or auth.uid() is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  perform 1 from public.family_households
  where id = p_household_id
    and owner_user_id = auth.uid()
  for update;

  if not found then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  if fire_nepal_private.household_owner_access_mode(p_household_id)
    is distinct from 'manage' then
    raise exception 'Family changes are paused' using errcode = '42501';
  end if;

  if p_name is null or char_length(trim(p_name)) not between 1 and 120 then
    raise exception 'Invalid family name' using errcode = '22023';
  end if;

  update public.family_households
  set name = trim(p_name), updated_at = now()
  where id = p_household_id;
end;
$$;

create or replace function public.delete_family_household(
  p_household_id uuid,
  p_confirmation text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_reminders uuid[];
begin
  if auth.role() is distinct from 'authenticated'
    or auth.uid() is null then
    raise exception 'Unauthorized' using errcode = '42501';
  end if;

  if p_confirmation is distinct from 'DELETE' then
    raise exception 'Confirmation required' using errcode = '22023';
  end if;

  perform 1 from public.family_households
  where id = p_household_id
    and owner_user_id = auth.uid()
  for update;

  if not found then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  if fire_nepal_private.household_owner_access_mode(p_household_id)
    is distinct from 'manage' then
    raise exception 'Family changes are paused' using errcode = '42501';
  end if;

  select array_agg(distinct reminder_id)
  into v_reminders
  from public.family_reminder_shares
  where household_id = p_household_id;

  delete from public.family_households
  where id = p_household_id;

  update public.scheduled_reminders r
  set shared_with_family = exists (
    select 1
    from public.family_reminder_shares s
    where s.reminder_id = r.id
      and s.revoked_at is null
  )
  where r.id = any(v_reminders);

end;
$$;

revoke all on function public.rename_family_household(uuid, text)
from public, anon, authenticated, service_role;

grant execute on function public.rename_family_household(uuid, text)
to authenticated;

revoke all on function public.delete_family_household(uuid, text)
from public, anon, authenticated, service_role;

grant execute on function public.delete_family_household(uuid, text)
to authenticated;

commit;
