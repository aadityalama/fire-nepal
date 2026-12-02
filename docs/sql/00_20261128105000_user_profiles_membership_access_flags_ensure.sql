-- FIRE Nepal: ensure user_profiles membership access-flag columns exist.
-- Production restore may lack membership_suspended_at / membership_archived_at
-- when 20260714120000 was never applied.
--
-- Apply BEFORE 20261128110000_user_profiles_membership_write_protect.sql.
--
-- ONE-TIME BACKFILL (canonical user_profiles wins)
--   * ADD COLUMN IF NOT EXISTS only. Plan, start, and expiry are never written.
--   * Fill a canonical flag only when it IS NULL and the legacy profiles value IS NOT NULL.
--   * Never overwrite a non-null canonical timestamp.
--   * Never copy a NULL legacy value over a canonical timestamp (does not clear suspension or archive).
--   * If both sides are non-null and differ, keep the canonical value and emit a count notice.
--   * A second run updates zero rows. Conflicts are not "fixed" by later runs.
--   * Completion is recorded in fire_nepal_private.membership_flag_backfill_done.
--     After that marker exists, a later run does not fill NULL canonical flags,
--     so a legitimate clear is not undone by stale profiles.suspended_at/archived_at.
--   * Does not replace the profiles sync trigger (that lands in 20261128110000).

alter table public.user_profiles
  add column if not exists membership_suspended_at timestamptz,
  add column if not exists membership_archived_at timestamptz;

comment on column public.user_profiles.membership_suspended_at is
  'When set, paid access is blocked until cleared. Canonical suspend flag (source of truth on user_profiles).';
comment on column public.user_profiles.membership_archived_at is
  'When set, member is archived. Canonical archive flag (source of truth on user_profiles).';

create schema if not exists fire_nepal_private;
revoke all on schema fire_nepal_private from public;

create table if not exists fire_nepal_private.membership_flag_backfill_done (
  singleton boolean primary key default true check (singleton),
  completed_at timestamptz not null default now(),
  rows_filled bigint not null
);
revoke all on table fire_nepal_private.membership_flag_backfill_done from public, anon, authenticated;

do $mirror$
declare
  v_conflict bigint := 0;
  v_filled bigint := 0;
begin
  if exists (select 1 from fire_nepal_private.membership_flag_backfill_done) then
    raise notice 'membership access-flag backfill already completed; cleared canonical flags are not refilled from legacy profiles';
    return;
  end if;

  if to_regclass('public.profiles') is null then
    raise notice 'public.profiles missing — skip suspend/archive backfill';
    return;
  end if;
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'suspended_at'
  ) or not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'archived_at'
  ) then
    raise notice 'profiles.suspended_at/archived_at missing — skip suspend/archive backfill';
    return;
  end if;

  select count(*) into v_conflict
  from public.user_profiles up
  join public.profiles p on p.id = up.id
  where (
      up.membership_suspended_at is not null
      and p.suspended_at is not null
      and up.membership_suspended_at is distinct from p.suspended_at
    )
    or (
      up.membership_archived_at is not null
      and p.archived_at is not null
      and up.membership_archived_at is distinct from p.archived_at
    );

  -- Canonical timestamps stay. Only empty canonical flags are filled once.
  update public.user_profiles up
  set
    membership_suspended_at = coalesce(up.membership_suspended_at, p.suspended_at),
    membership_archived_at = coalesce(up.membership_archived_at, p.archived_at)
  from public.profiles p
  where p.id = up.id
    and (
      (up.membership_suspended_at is null and p.suspended_at is not null)
      or (up.membership_archived_at is null and p.archived_at is not null)
    );

  get diagnostics v_filled = row_count;
  insert into fire_nepal_private.membership_flag_backfill_done (singleton, rows_filled)
  values (true, v_filled);
  raise notice 'membership access-flag backfill filled % rows; % conflicts kept canonical user_profiles values',
    v_filled, v_conflict;
end;
$mirror$;
