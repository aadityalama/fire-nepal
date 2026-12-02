begin;

create or replace function public.unshare_personal_reminder(
  p_reminder_id uuid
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

  if not exists (
    select 1
    from public.scheduled_reminders
    where id = p_reminder_id
      and user_id = auth.uid()
  ) then
    raise exception 'Owner access required'
      using errcode = '42501';
  end if;

  delete from public.family_reminder_shares
  where reminder_id = p_reminder_id
    and shared_by = auth.uid()
    and revoked_at is null;
end;
$$;

revoke all on function
public.unshare_personal_reminder(uuid)
from public, anon, authenticated, service_role;

grant execute on function
public.unshare_personal_reminder(uuid)
to authenticated;

commit;
