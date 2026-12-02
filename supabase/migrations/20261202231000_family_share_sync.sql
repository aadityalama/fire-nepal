begin;

create or replace function
fire_nepal_private.sync_family_share_flag()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
begin
  if TG_OP = 'DELETE' then
    v_id := OLD.reminder_id;
  else
    v_id := NEW.reminder_id;
  end if;

  perform 1
  from public.scheduled_reminders
  where id = v_id
  for no key update;

  if found then
    update public.scheduled_reminders r
    set shared_with_family = exists (
      select 1
      from public.family_reminder_shares s
      where s.reminder_id = v_id
        and s.revoked_at is null
    )
    where r.id = v_id;
  end if;

  return null;
end;
$$;

revoke all on function
fire_nepal_private.sync_family_share_flag()
from public, anon, authenticated;

drop trigger if exists family_share_sync_flag on public.family_reminder_shares;

create trigger family_share_sync_flag
after insert or update or delete
on public.family_reminder_shares
for each row execute function
fire_nepal_private.sync_family_share_flag();

commit;
