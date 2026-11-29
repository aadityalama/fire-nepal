-- FIRE Nepal: ensure user_profiles membership access-flag columns exist.
-- Production restore (mnxxcewvgnohsavojdzu) may lack membership_suspended_at /
-- membership_archived_at when 20260714120000 was never applied.
--
-- Safe / additive / idempotent:
--   * ADD COLUMN IF NOT EXISTS only
--   * Does NOT rewrite membership_plan / membership_start / membership_expiry
--   * One-time mirror of suspend/archive flags from public.profiles when present
--   * Does NOT replace sync trigger body (never-demote + protect land in 110000)
--
-- Apply BEFORE 20261128110000_user_profiles_membership_write_protect.sql.

alter table public.user_profiles
  add column if not exists membership_suspended_at timestamptz,
  add column if not exists membership_archived_at timestamptz;

comment on column public.user_profiles.membership_suspended_at is
  'When set, paid access is blocked until cleared. Canonical suspend flag (SOT on user_profiles).';
comment on column public.user_profiles.membership_archived_at is
  'When set, member is archived. Canonical archive flag (SOT on user_profiles).';

-- Mirror lifecycle flags from profiles → user_profiles without touching plan/expiry.
-- Only runs when public.profiles exists; preserves existing non-null flags when already equal.
do $mirror$
begin
  if to_regclass('public.profiles') is null then
    raise notice 'public.profiles missing — skip suspend/archive mirror';
    return;
  end if;

  update public.user_profiles up
  set
    membership_suspended_at = p.suspended_at,
    membership_archived_at = p.archived_at,
    updated_at = now()
  from public.profiles p
  where p.id = up.id
    and (
      up.membership_suspended_at is distinct from p.suspended_at
      or up.membership_archived_at is distinct from p.archived_at
    );
end;
$mirror$;
