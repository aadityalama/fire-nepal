begin;

create or replace function
fire_nepal_private.enforce_reminder_share_privacy()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if TG_OP = 'INSERT' then
    NEW.shared_with_family := false;
  else
    NEW.shared_with_family := exists (
      select 1
      from public.family_reminder_shares s
      where s.reminder_id = NEW.id
        and s.revoked_at is null
    );
  end if;
  return NEW;
end;
$$;

revoke all on function
fire_nepal_private.enforce_reminder_share_privacy()
from public, anon, authenticated;

create trigger enforce_reminder_share_privacy
before insert or update of shared_with_family
on public.scheduled_reminders
for each row execute function
fire_nepal_private.enforce_reminder_share_privacy();

update public.scheduled_reminders r
set shared_with_family = exists (
  select 1
  from public.family_reminder_shares s
  where s.reminder_id = r.id
    and s.revoked_at is null
)
where r.shared_with_family is distinct from (
  exists (
    select 1
    from public.family_reminder_shares s
    where s.reminder_id = r.id
      and s.revoked_at is null
  )
);

commit;
