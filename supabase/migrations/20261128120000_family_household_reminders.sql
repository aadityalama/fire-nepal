-- FIRE Nepal: multi-user Smart Family Reminder households (security-hardened)
-- Explicit reminder shares only — shared_with_family boolean alone does NOT grant cross-account access.
-- Prerequisites (apply first):
--   20261128105000_user_profiles_membership_access_flags_ensure.sql
--   20261128110000_user_profiles_membership_write_protect.sql
-- Apply via versioned migration; do not run against production without approval.
-- Not previously applied to production (tables missing as of preview blocker).

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Households
-- ---------------------------------------------------------------------------
create table if not exists public.family_households (
  id uuid primary key default gen_random_uuid (),
  name text not null check (char_length(trim(name)) between 1 and 120),
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists family_households_owner_idx
  on public.family_households (owner_user_id);

create unique index if not exists family_households_one_active_owner_idx
  on public.family_households (owner_user_id);

-- ---------------------------------------------------------------------------
-- Members
-- ---------------------------------------------------------------------------
create table if not exists public.family_household_members (
  id uuid primary key default gen_random_uuid (),
  household_id uuid not null references public.family_households (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  can_view_shared boolean not null default true,
  can_edit_shared boolean not null default false,
  can_mark_paid boolean not null default true,
  can_ping boolean not null default false,
  status text not null default 'active' check (status in ('active', 'removed')),
  joined_at timestamptz not null default now(),
  removed_at timestamptz,
  unique (household_id, user_id)
);

create index if not exists family_household_members_user_active_idx
  on public.family_household_members (user_id)
  where status = 'active';

create index if not exists family_household_members_household_active_idx
  on public.family_household_members (household_id)
  where status = 'active';

-- ---------------------------------------------------------------------------
-- Invitations (token hash only — never store raw tokens)
-- ---------------------------------------------------------------------------
create table if not exists public.family_household_invitations (
  id uuid primary key default gen_random_uuid (),
  household_id uuid not null references public.family_households (id) on delete cascade,
  email text not null,
  invited_by uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'expired', 'revoked')),
  expires_at timestamptz not null,
  accepted_by uuid references auth.users (id) on delete set null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists family_household_invitations_household_status_idx
  on public.family_household_invitations (household_id, status);

create index if not exists family_household_invitations_email_pending_idx
  on public.family_household_invitations (lower(email))
  where status = 'pending';

-- ---------------------------------------------------------------------------
-- Explicit reminder shares (opt-in per reminder + household)
-- ---------------------------------------------------------------------------
create table if not exists public.family_reminder_shares (
  id uuid primary key default gen_random_uuid (),
  reminder_id uuid not null references public.scheduled_reminders (id) on delete cascade,
  household_id uuid not null references public.family_households (id) on delete cascade,
  shared_by uuid not null references auth.users (id) on delete cascade,
  can_edit boolean not null default false,
  can_mark_paid boolean not null default true,
  auto_notify_family boolean not null default false,
  shared_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (reminder_id, household_id)
);

create index if not exists family_reminder_shares_household_active_idx
  on public.family_reminder_shares (household_id)
  where revoked_at is null;

create index if not exists family_reminder_shares_reminder_active_idx
  on public.family_reminder_shares (reminder_id)
  where revoked_at is null;

-- ---------------------------------------------------------------------------
-- Persistent in-app notifications (cloud)
-- ---------------------------------------------------------------------------
create table if not exists public.family_notifications (
  id uuid primary key default gen_random_uuid (),
  household_id uuid not null references public.family_households (id) on delete cascade,
  recipient_user_id uuid not null references auth.users (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('family_ping', 'share_granted', 'share_revoked', 'invite', 'member_update', 'other')),
  title text not null,
  body text not null,
  payload jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists family_notifications_recipient_created_idx
  on public.family_notifications (recipient_user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Delivery history (in-app + email) with idempotency
-- ---------------------------------------------------------------------------
create table if not exists public.family_notification_deliveries (
  id uuid primary key default gen_random_uuid (),
  notification_id uuid not null references public.family_notifications (id) on delete cascade,
  channel text not null check (channel in ('in_app', 'email')),
  status text not null check (status in ('queued', 'sent', 'failed', 'skipped')),
  provider_message text,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists family_notification_deliveries_notification_idx
  on public.family_notification_deliveries (notification_id);

-- ---------------------------------------------------------------------------
-- Manual ping batches (rate limit + cooldown + audit)
-- ---------------------------------------------------------------------------
create table if not exists public.family_ping_batches (
  id uuid primary key default gen_random_uuid (),
  household_id uuid not null references public.family_households (id) on delete cascade,
  actor_user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null,
  reminder_count integer not null default 0,
  recipient_count integer not null default 0,
  email_sent integer not null default 0,
  email_failed integer not null default 0,
  in_app_sent integer not null default 0,
  status text not null default 'completed'
    check (status in ('preview', 'claimed', 'completed', 'failed', 'rate_limited')),
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists family_ping_batches_household_created_idx
  on public.family_ping_batches (household_id, created_at desc);

create index if not exists family_ping_batches_actor_created_idx
  on public.family_ping_batches (actor_user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helpers. End-user RPCs stay in public. Trigger helpers stay in
-- fire_nepal_private so PostgREST does not expose them.
-- search_path is pg_catalog, public. Sensitive references are schema-qualified.
-- fire_nepal.family_member_write is not an authorization mechanism.
--
-- Owner Elite lapse (existing behavior, not a new policy):
--   Household, member, invitation, share, and reminder rows are not deleted
--   when the owner's Elite membership expires, is suspended, archived, or
--   downgraded. The owner can no longer create a household, invite, share, or
--   notify. Existing member flags are left as they are. Whether members should
--   also lose access when the owner loses Elite requires project-owner approval.
-- ---------------------------------------------------------------------------

create schema if not exists fire_nepal_private;
revoke all on schema fire_nepal_private from public;
grant usage on schema fire_nepal_private to authenticated, service_role;

create table if not exists fire_nepal_private.feature_gates (
  feature_key text primary key,
  enabled boolean not null default false,
  note text not null,
  updated_at timestamptz not null default now()
);

insert into fire_nepal_private.feature_gates (feature_key, enabled, note)
values (
  'family_household',
  true,
  'Disable via the safe feature rollback. Data is retained.'
)
on conflict (feature_key) do nothing;

revoke all on table fire_nepal_private.feature_gates from public, anon, authenticated, service_role;

create or replace function fire_nepal_private.family_household_enabled()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select coalesce(
    (select g.enabled from fire_nepal_private.feature_gates g where g.feature_key = 'family_household'),
    false
  );
$$;

revoke all on function fire_nepal_private.family_household_enabled() from public, anon;
grant execute on function fire_nepal_private.family_household_enabled() to authenticated, service_role;

alter table public.family_ping_batches
  drop constraint if exists family_ping_batches_idempotency_key_key;

create unique index if not exists family_ping_batches_household_actor_idem_uidx
  on public.family_ping_batches (household_id, actor_user_id, idempotency_key);

create or replace function public.user_has_active_elite_entitlement(p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_plan text;
  v_expiry timestamptz;
  v_suspended timestamptz;
  v_archived timestamptz;
begin
  if p_user_id is null then
    return false;
  end if;
  if auth.role() = 'authenticated' and auth.uid() is distinct from p_user_id then
    return false;
  end if;
  if auth.role() = 'anon' then
    return false;
  end if;

  select
    lower(coalesce(up.membership_plan, 'free')),
    up.membership_expiry,
    up.membership_suspended_at,
    up.membership_archived_at
  into v_plan, v_expiry, v_suspended, v_archived
  from public.user_profiles up
  where up.id = p_user_id;

  if not found then
    return false;
  end if;
  if v_archived is not null or v_suspended is not null then
    return false;
  end if;
  if v_plan is distinct from 'elite' then
    return false;
  end if;
  -- Null expiry on a paid plan stays active. A past expiry does not.
  if v_expiry is not null and v_expiry < now() then
    return false;
  end if;
  return true;
end;
$$;

revoke all on function public.user_has_active_elite_entitlement(uuid) from public, anon;
grant execute on function public.user_has_active_elite_entitlement(uuid) to authenticated, service_role;

-- manage: owner has active Elite. readonly: expired or downgraded; rows stay, writes stop.
-- blocked: owner is suspended or archived; family reads stop. Personal reminders are untouched.
-- Renewal or unsuspend changes the result without rewriting household rows.
create or replace function fire_nepal_private.household_owner_access_mode(p_household_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_owner uuid;
  v_plan text;
  v_expiry timestamptz;
  v_suspended timestamptz;
  v_archived timestamptz;
begin
  if p_household_id is null then
    return 'blocked';
  end if;
  select h.owner_user_id into v_owner
  from public.family_households h
  where h.id = p_household_id;
  if not found then
    return 'blocked';
  end if;

  select
    lower(coalesce(up.membership_plan, 'free')),
    up.membership_expiry,
    up.membership_suspended_at,
    up.membership_archived_at
  into v_plan, v_expiry, v_suspended, v_archived
  from public.user_profiles up
  where up.id = v_owner;

  if v_archived is not null or v_suspended is not null then
    return 'blocked';
  end if;
  if v_plan = 'elite' and (v_expiry is null or v_expiry >= now()) then
    return 'manage';
  end if;
  return 'readonly';
end;
$$;

revoke all on function fire_nepal_private.household_owner_access_mode(uuid) from public, anon;
grant execute on function fire_nepal_private.household_owner_access_mode(uuid) to authenticated, service_role;

create or replace function public.family_household_access_mode(p_household_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_household_id is null then
    return 'blocked';
  end if;
  if auth.role() = 'anon' then
    return 'blocked';
  end if;
  if auth.role() = 'authenticated' then
    if not (
      public.is_family_household_owner(p_household_id, auth.uid())
      or public.is_active_family_household_member(p_household_id, auth.uid())
    ) then
      return 'blocked';
    end if;
  elsif auth.role() is distinct from 'service_role'
    and not (auth.role() is null and session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin')) then
    return 'blocked';
  end if;
  return fire_nepal_private.household_owner_access_mode(p_household_id);
end;
$$;

revoke all on function public.family_household_access_mode(uuid) from public, anon;
grant execute on function public.family_household_access_mode(uuid) to authenticated, service_role;

create or replace function public.is_active_family_household_member(p_household_id uuid, p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_household_id is null or p_user_id is null then
    return false;
  end if;
  if auth.role() in ('anon') then
    return false;
  end if;
  if auth.role() = 'authenticated' and auth.uid() is distinct from p_user_id then
    return false;
  end if;
  if auth.role() is null and current_user in ('anon', 'authenticated', 'authenticator') then
    return false;
  end if;
  return exists (
    select 1
    from public.family_household_members m
    where m.household_id = p_household_id
      and m.user_id = p_user_id
      and m.status = 'active'
  );
end;
$$;

revoke all on function public.is_active_family_household_member(uuid, uuid) from public, anon;
grant execute on function public.is_active_family_household_member(uuid, uuid) to authenticated, service_role;

create or replace function public.is_family_household_owner(p_household_id uuid, p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_household_id is null or p_user_id is null then
    return false;
  end if;
  if auth.role() = 'anon' then
    return false;
  end if;
  if auth.role() = 'authenticated' and auth.uid() is distinct from p_user_id then
    return false;
  end if;
  if auth.role() is null and current_user in ('anon', 'authenticated', 'authenticator') then
    return false;
  end if;
  return exists (
    select 1
    from public.family_households h
    where h.id = p_household_id
      and h.owner_user_id = p_user_id
  );
end;
$$;

revoke all on function public.is_family_household_owner(uuid, uuid) from public, anon;
grant execute on function public.is_family_household_owner(uuid, uuid) to authenticated, service_role;

create or replace function fire_nepal_private.family_household_members_protect_privileges()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if tg_name is null then
    raise exception 'direct calls are not allowed' using errcode = '42501';
  end if;
  -- Ignore fire_nepal.family_member_write. Owner-definer RPCs run as the
  -- migration owner and are allowed only after those RPCs authorize the action.
  if fire_nepal_private.statement_is_trusted(true) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    raise exception 'Direct member inserts are not allowed' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if new.household_id is distinct from old.household_id
      or new.user_id is distinct from old.user_id
      or new.role is distinct from old.role
      or new.status is distinct from old.status
      or new.can_view_shared is distinct from old.can_view_shared
      or new.can_edit_shared is distinct from old.can_edit_shared
      or new.can_mark_paid is distinct from old.can_mark_paid
      or new.can_ping is distinct from old.can_ping
      or new.removed_at is distinct from old.removed_at then
      raise exception 'Member privilege fields are not directly updatable' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function fire_nepal_private.family_household_members_protect_privileges() from public, anon;
grant execute on function fire_nepal_private.family_household_members_protect_privileges() to authenticated, service_role;

drop trigger if exists family_household_members_protect_privileges on public.family_household_members;
drop function if exists public.family_household_members_protect_privileges();
create trigger family_household_members_protect_privileges
  before insert or update on public.family_household_members
  for each row
  execute function fire_nepal_private.family_household_members_protect_privileges();

create or replace function fire_nepal_private.family_reminder_shares_protect_identity()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_name is null then
    raise exception 'direct calls are not allowed' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.scheduled_reminders r
    where r.id = new.reminder_id
      and r.user_id = new.shared_by
  ) then
    raise exception 'Shared reminder must belong to shared_by' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if new.reminder_id is distinct from old.reminder_id
      or new.household_id is distinct from old.household_id
      or new.shared_by is distinct from old.shared_by then
      raise exception 'reminder_id, household_id, and shared_by are immutable' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function fire_nepal_private.family_reminder_shares_protect_identity() from public, anon;
grant execute on function fire_nepal_private.family_reminder_shares_protect_identity() to authenticated, service_role;

drop trigger if exists family_reminder_shares_protect_identity on public.family_reminder_shares;
drop function if exists public.family_reminder_shares_protect_identity();
create trigger family_reminder_shares_protect_identity
  before insert or update on public.family_reminder_shares
  for each row
  execute function fire_nepal_private.family_reminder_shares_protect_identity();

create or replace function public.create_family_household(p_name text)
returns public.family_households
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_row public.family_households;
begin
  if not fire_nepal_private.family_household_enabled() then
    raise exception 'Family Household is temporarily disabled' using errcode = '42501';
  end if;
  if auth.role() is distinct from 'authenticated' or v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) > 120 then
    raise exception 'Household name is required (1-120 characters)' using errcode = '22023';
  end if;
  if not public.user_has_active_elite_entitlement(v_uid) then
    raise exception 'Elite membership required to create a family household' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(911281201, hashtext(v_uid::text));
  if exists (select 1 from public.family_households h where h.owner_user_id = v_uid) then
    raise exception 'You already own a household' using errcode = '23505';
  end if;

  insert into public.family_households (name, owner_user_id)
  values (v_name, v_uid)
  returning * into v_row;

  insert into public.family_household_members (
    household_id, user_id, role,
    can_view_shared, can_edit_shared, can_mark_paid, can_ping, status
  ) values (
    v_row.id, v_uid, 'owner',
    true, true, true, true, 'active'
  );
  return v_row;
exception
  when unique_violation then
    raise exception 'You already own a household' using errcode = '23505';
end;
$$;

revoke all on function public.create_family_household(text) from public, anon;
grant execute on function public.create_family_household(text) to authenticated, service_role;

drop function if exists public.accept_family_household_invitation(text);

-- Returns jsonb so an expired invitation can be marked and committed.
-- Raising after that update would roll the status change back.
-- Success: {"ok":true,"householdId":"..."}.
-- Expired: {"ok":false,"code":"expired"} (status is persisted when the caller commits).
-- Other authorization failures raise and roll back.
create or replace function public.accept_family_household_invitation(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_confirmed timestamptz;
  v_invite public.family_household_invitations%rowtype;
  v_member public.family_household_members%rowtype;
  v_consumed text;
  v_updated integer;
  v_mode text;
begin
  if not fire_nepal_private.family_household_enabled() then
    raise exception 'Family Household is temporarily disabled' using errcode = '42501';
  end if;
  if auth.role() is distinct from 'authenticated' or v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_token_hash is null or char_length(btrim(p_token_hash)) < 32 then
    raise exception 'Invalid invitation token' using errcode = '22023';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'auth' and table_name = 'users' and column_name = 'email_confirmed_at'
  ) then
    raise exception 'Verified email required to accept an invitation' using errcode = '42501';
  end if;

  select lower(btrim(coalesce(u.email, ''))), u.email_confirmed_at
    into v_email, v_confirmed
  from auth.users u
  where u.id = v_uid;
  if v_email is null or v_email = '' then
    raise exception 'Account email required' using errcode = '22023';
  end if;
  if v_confirmed is null then
    raise exception 'Verified email required to accept an invitation' using errcode = '42501';
  end if;

  select *
    into v_invite
  from public.family_household_invitations i
  where i.token_hash = btrim(p_token_hash)
  for update;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;
  v_mode := fire_nepal_private.household_owner_access_mode(v_invite.household_id);
  if v_mode = 'blocked' then
    raise exception 'Family access is blocked while the household owner is suspended or archived' using errcode = '42501';
  end if;
  if v_mode is distinct from 'manage' then
    raise exception 'Family invitations are paused until the owner renews Elite' using errcode = '42501';
  end if;
  if v_invite.status = 'revoked' or v_invite.revoked_at is not null then
    raise exception 'Invitation is revoked' using errcode = '42501';
  end if;
  if v_invite.status is distinct from 'pending' then
    raise exception 'Invitation is %', v_invite.status using errcode = '23505';
  end if;
  if v_invite.expires_at <= now() then
    update public.family_household_invitations
      set status = 'expired'
      where id = v_invite.id
        and status = 'pending';
    return jsonb_build_object('ok', false, 'code', 'expired');
  end if;
  if lower(btrim(v_invite.email)) is distinct from v_email then
    raise exception 'Sign in with the invited email address to accept' using errcode = '42501';
  end if;
  if not exists (select 1 from public.family_households h where h.id = v_invite.household_id) then
    raise exception 'Household not found' using errcode = 'P0002';
  end if;

  select * into v_member
  from public.family_household_members m
  where m.household_id = v_invite.household_id
    and m.user_id = v_uid
  for update;

  if found then
    if v_member.role = 'owner' then
      raise exception 'Owner membership cannot be altered via invitation' using errcode = '42501';
    end if;
    if v_member.status = 'active' then
      null; -- keep the active member's existing permissions
    elsif v_member.status = 'removed' then
      update public.family_household_members
      set
        status = 'active',
        removed_at = null,
        role = 'member',
        can_view_shared = true,
        can_edit_shared = false,
        can_mark_paid = true,
        can_ping = false,
        joined_at = now()
      where id = v_member.id
        and role is distinct from 'owner';
      get diagnostics v_updated = row_count;
      if v_updated <> 1 then
        raise exception 'Removed member could not be reactivated' using errcode = '42501';
      end if;
    else
      raise exception 'Member cannot be reactivated' using errcode = '42501';
    end if;
  else
    insert into public.family_household_members (
      household_id, user_id, role,
      can_view_shared, can_edit_shared, can_mark_paid, can_ping, status
    ) values (
      v_invite.household_id, v_uid, 'member',
      true, false, true, false, 'active'
    );
  end if;

  v_consumed := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  update public.family_household_invitations
  set
    status = 'accepted',
    accepted_by = v_uid,
    accepted_at = now(),
    token_hash = v_consumed
  where id = v_invite.id
    and status = 'pending'
    and token_hash = btrim(p_token_hash);
  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'Invitation already consumed' using errcode = '23505';
  end if;

  return jsonb_build_object('ok', true, 'householdId', v_invite.household_id);
end;
$$;

revoke all on function public.accept_family_household_invitation(text) from public, anon, service_role;
grant execute on function public.accept_family_household_invitation(text) to authenticated;

create or replace function public.leave_family_household(p_household_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_updated integer;
begin
  if not fire_nepal_private.family_household_enabled() then
    raise exception 'Family Household is temporarily disabled' using errcode = '42501';
  end if;
  if auth.role() is distinct from 'authenticated' or v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select m.role into v_role
  from public.family_household_members m
  where m.household_id = p_household_id
    and m.user_id = v_uid
    and m.status = 'active'
  for update;
  if v_role is null then
    raise exception 'Not a household member' using errcode = 'P0002';
  end if;
  if v_role = 'owner' then
    raise exception 'Owners cannot leave — transfer ownership or delete the household' using errcode = '22023';
  end if;
  update public.family_household_members
  set status = 'removed', removed_at = now()
  where household_id = p_household_id
    and user_id = v_uid
    and status = 'active'
    and role is distinct from 'owner';
  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'Not a household member' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.leave_family_household(uuid) from public, anon, service_role;
grant execute on function public.leave_family_household(uuid) to authenticated;

create or replace function public.mark_family_notification_read(p_notification_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_updated integer;
begin
  if not fire_nepal_private.family_household_enabled() then
    raise exception 'Family Household is temporarily disabled' using errcode = '42501';
  end if;
  if auth.role() is distinct from 'authenticated' or v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  update public.family_notifications
  set read_at = coalesce(read_at, now())
  where id = p_notification_id
    and recipient_user_id = v_uid;
  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'Notification not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.mark_family_notification_read(uuid) from public, anon, service_role;
grant execute on function public.mark_family_notification_read(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Least-privilege grants
-- ---------------------------------------------------------------------------
revoke all on table public.family_households from public, anon, authenticated;
revoke all on table public.family_household_members from public, anon, authenticated;
revoke all on table public.family_household_invitations from public, anon, authenticated;
revoke all on table public.family_reminder_shares from public, anon, authenticated;
revoke all on table public.family_notifications from public, anon, authenticated;
revoke all on table public.family_notification_deliveries from public, anon, authenticated;
revoke all on table public.family_ping_batches from public, anon, authenticated;

grant select on table public.family_households to authenticated;
grant select on table public.family_household_members to authenticated;
grant select (
  id, household_id, email, invited_by, status, expires_at,
  accepted_by, accepted_at, revoked_at, created_at
) on table public.family_household_invitations to authenticated;
revoke select (token_hash) on table public.family_household_invitations from public, anon, authenticated;

grant select on table public.family_reminder_shares to authenticated;
grant select on table public.family_notifications to authenticated;
grant select on table public.family_notification_deliveries to authenticated;
grant select (
  id, household_id, actor_user_id, reminder_count, recipient_count,
  email_sent, email_failed, in_app_sent, status, created_at
) on table public.family_ping_batches to authenticated;
revoke select (summary, idempotency_key) on table public.family_ping_batches from public, anon, authenticated;

grant all on table public.family_households to service_role;
grant all on table public.family_household_members to service_role;
grant all on table public.family_household_invitations to service_role;
grant all on table public.family_reminder_shares to service_role;
grant all on table public.family_notifications to service_role;
grant all on table public.family_notification_deliveries to service_role;
grant all on table public.family_ping_batches to service_role;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.family_households enable row level security;
alter table public.family_household_members enable row level security;
alter table public.family_household_invitations enable row level security;
alter table public.family_reminder_shares enable row level security;
alter table public.family_notifications enable row level security;
alter table public.family_notification_deliveries enable row level security;
alter table public.family_ping_batches enable row level security;

drop policy if exists family_households_select on public.family_households;
create policy family_households_select on public.family_households
  for select to authenticated
  using (
    fire_nepal_private.household_owner_access_mode(id) is distinct from 'blocked'
    and (
      owner_user_id = auth.uid()
      or public.is_active_family_household_member(id, auth.uid())
    )
  );

drop policy if exists family_household_members_select on public.family_household_members;
create policy family_household_members_select on public.family_household_members
  for select to authenticated
  using (
    fire_nepal_private.household_owner_access_mode(household_id) is distinct from 'blocked'
    and (
      user_id = auth.uid()
      or public.is_active_family_household_member(household_id, auth.uid())
    )
  );

drop policy if exists family_household_invitations_select on public.family_household_invitations;
create policy family_household_invitations_select on public.family_household_invitations
  for select to authenticated
  using (
    fire_nepal_private.household_owner_access_mode(household_id) is distinct from 'blocked'
    and (
      invited_by = auth.uid()
      or public.is_family_household_owner(household_id, auth.uid())
    )
  );

drop policy if exists family_reminder_shares_select on public.family_reminder_shares;
create policy family_reminder_shares_select on public.family_reminder_shares
  for select to authenticated
  using (
    fire_nepal_private.household_owner_access_mode(household_id) is distinct from 'blocked'
    and (
    shared_by = auth.uid()
    or (
      revoked_at is null
      and public.is_active_family_household_member(household_id, auth.uid())
      and exists (
        select 1
        from public.family_household_members m
        where m.household_id = family_reminder_shares.household_id
          and m.user_id = auth.uid()
          and m.status = 'active'
          and m.can_view_shared = true
      )
    )
    )
  );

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
        and fire_nepal_private.household_owner_access_mode(s.household_id) is distinct from 'blocked'
    )
  );

drop policy if exists family_notifications_select on public.family_notifications;
create policy family_notifications_select on public.family_notifications
  for select to authenticated
  using (
    recipient_user_id = auth.uid()
    and fire_nepal_private.household_owner_access_mode(household_id) is distinct from 'blocked'
  );

drop policy if exists family_notifications_update on public.family_notifications;

drop policy if exists family_notification_deliveries_select on public.family_notification_deliveries;
create policy family_notification_deliveries_select on public.family_notification_deliveries
  for select to authenticated
  using (
    exists (
      select 1
      from public.family_notifications n
      where n.id = notification_id
        and n.recipient_user_id = auth.uid()
        and fire_nepal_private.household_owner_access_mode(n.household_id) is distinct from 'blocked'
    )
  );

drop policy if exists family_ping_batches_select on public.family_ping_batches;
create policy family_ping_batches_select on public.family_ping_batches
  for select to authenticated
  using (
    fire_nepal_private.household_owner_access_mode(household_id) is distinct from 'blocked'
    and (
      actor_user_id = auth.uid()
      or public.is_family_household_owner(household_id, auth.uid())
    )
  );

create or replace function fire_nepal_private.family_household_require_manage()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_household uuid;
  v_mode text;
begin
  if tg_name is null then
    raise exception 'direct calls are not allowed' using errcode = '42501';
  end if;
  v_household := new.household_id;
  v_mode := fire_nepal_private.household_owner_access_mode(v_household);
  if v_mode = 'manage' then
    return new;
  end if;
  if v_mode = 'blocked' then
    raise exception 'Family access is blocked while the household owner is suspended or archived'
      using errcode = '42501';
  end if;
  raise exception 'Family changes are paused until the owner renews Elite' using errcode = '42501';
end;
$$;

revoke all on function fire_nepal_private.family_household_require_manage() from public, anon;
grant execute on function fire_nepal_private.family_household_require_manage() to authenticated, service_role;

drop trigger if exists family_household_invitations_require_manage on public.family_household_invitations;
create trigger family_household_invitations_require_manage
  before insert or update on public.family_household_invitations
  for each row
  execute function fire_nepal_private.family_household_require_manage();

drop trigger if exists family_reminder_shares_require_manage on public.family_reminder_shares;
create trigger family_reminder_shares_require_manage
  before insert or update on public.family_reminder_shares
  for each row
  execute function fire_nepal_private.family_household_require_manage();

drop policy if exists family_households_insert on public.family_households;
drop policy if exists family_households_update on public.family_households;
drop policy if exists family_households_delete on public.family_households;
drop policy if exists family_household_members_insert on public.family_household_members;
drop policy if exists family_household_members_update on public.family_household_members;
drop policy if exists family_household_members_delete on public.family_household_members;
drop policy if exists family_household_invitations_insert on public.family_household_invitations;
drop policy if exists family_household_invitations_update on public.family_household_invitations;
drop policy if exists family_household_invitations_delete on public.family_household_invitations;
drop policy if exists family_reminder_shares_insert on public.family_reminder_shares;
drop policy if exists family_reminder_shares_update on public.family_reminder_shares;
drop policy if exists family_reminder_shares_delete on public.family_reminder_shares;
drop policy if exists family_notifications_insert on public.family_notifications;
drop policy if exists family_ping_batches_insert on public.family_ping_batches;
drop policy if exists family_ping_batches_update on public.family_ping_batches;

-- ---------------------------------------------------------------------------
-- Notify claim. Backend-only: authenticated and anon have no EXECUTE.
-- Cooldown (900s) and hourly cap (6) are server constants. Caller-supplied
-- limits are not accepted. Idempotency is household + actor + key.
-- Rate-limit denials do not insert rows. Pending claims count toward limits.
-- ---------------------------------------------------------------------------
drop function if exists public.claim_family_ping_batch(uuid, uuid, text, integer, integer);

create or replace function public.claim_family_ping_batch(
  p_household_id uuid,
  p_actor_user_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  c_cooldown_seconds constant integer := 900;
  c_max_per_hour constant integer := 6;
  c_stale interval := interval '15 minutes';
  v_key text := left(btrim(coalesce(p_idempotency_key, '')), 128);
  v_jwt text := nullif(btrim(coalesce(auth.role(), '')), '');
  v_existing public.family_ping_batches%rowtype;
  v_member public.family_household_members%rowtype;
  v_reuse boolean := false;
  v_recent timestamptz;
  v_hour_count integer;
  v_remaining integer;
  v_id uuid;
begin
  if not fire_nepal_private.family_household_enabled() then
    raise exception 'Family Household is temporarily disabled' using errcode = '42501';
  end if;
  if p_household_id is null or p_actor_user_id is null then
    raise exception 'household and actor required' using errcode = '22023';
  end if;
  if v_key !~ '^[A-Za-z0-9_.:-]{8,128}$' then
    raise exception 'idempotencyKey is invalid' using errcode = '22023';
  end if;
  if v_jwt is distinct from 'service_role' then
    if not (v_jwt is null and session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin')) then
      raise exception 'Family notify claim is not available to this caller' using errcode = '42501';
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    911281200,
    hashtext(p_household_id::text || ':' || p_actor_user_id::text)
  );

  select * into v_member
  from public.family_household_members m
  where m.household_id = p_household_id
    and m.user_id = p_actor_user_id
    and m.status = 'active';
  if not found then
    raise exception 'Active household membership required' using errcode = '42501';
  end if;
  if v_member.role is distinct from 'owner' and v_member.can_ping is not true then
    raise exception 'Notify permission required' using errcode = '42501';
  end if;
  if fire_nepal_private.household_owner_access_mode(p_household_id) = 'blocked' then
    raise exception 'Family access is blocked while the household owner is suspended or archived' using errcode = '42501';
  end if;
  if fire_nepal_private.household_owner_access_mode(p_household_id) is distinct from 'manage' then
    raise exception 'Family notifications are paused until the owner renews Elite' using errcode = '42501';
  end if;

  update public.family_ping_batches b
  set status = 'failed',
      summary = jsonb_build_object('error', 'stale_claim_recovered')
  where b.household_id = p_household_id
    and b.actor_user_id = p_actor_user_id
    and b.status = 'claimed'
    and b.created_at < now() - c_stale;

  select * into v_existing
  from public.family_ping_batches b
  where b.household_id = p_household_id
    and b.actor_user_id = p_actor_user_id
    and b.idempotency_key = v_key
  for update;

  if found then
    if v_existing.status = 'completed' then
      return jsonb_build_object(
        'status', 'duplicate',
        'batchId', v_existing.id,
        'inAppSent', v_existing.in_app_sent,
        'emailSent', v_existing.email_sent,
        'emailFailed', v_existing.email_failed
      );
    end if;
    if v_existing.status = 'claimed' then
      return jsonb_build_object('status', 'in_progress', 'batchId', v_existing.id);
    end if;
    if v_existing.status = 'failed' then
      v_reuse := true;
    else
      return jsonb_build_object(
        'status', 'rate_limited',
        'batchId', v_existing.id,
        'error', 'Rate limited'
      );
    end if;
  end if;

  select b.created_at into v_recent
  from public.family_ping_batches b
  where b.household_id = p_household_id
    and b.actor_user_id = p_actor_user_id
    and b.status in ('completed', 'claimed')
    and b.created_at >= now() - make_interval(secs => c_cooldown_seconds)
    and (v_existing.id is null or b.id is distinct from v_existing.id)
  order by b.created_at desc
  limit 1;

  if v_recent is not null then
    v_remaining := greatest(
      0,
      c_cooldown_seconds - floor(extract(epoch from (now() - v_recent)))::integer
    );
    return jsonb_build_object(
      'status', 'rate_limited',
      'cooldown', v_remaining,
      'error', format('Please wait %ss before notifying family again', v_remaining)
    );
  end if;

  select count(*)::integer into v_hour_count
  from public.family_ping_batches b
  where b.household_id = p_household_id
    and b.actor_user_id = p_actor_user_id
    and b.status in ('completed', 'claimed', 'failed')
    and b.created_at >= now() - interval '1 hour'
    and (not v_reuse or b.id is distinct from v_existing.id);

  if v_hour_count >= c_max_per_hour then
    return jsonb_build_object(
      'status', 'rate_limited',
      'error', 'Hourly family notify limit reached'
    );
  end if;

  if v_reuse then
    update public.family_ping_batches
    set
      status = 'claimed',
      summary = '{}'::jsonb,
      created_at = now(),
      in_app_sent = 0,
      email_sent = 0,
      email_failed = 0,
      reminder_count = 0,
      recipient_count = 0
    where id = v_existing.id
      and household_id = p_household_id
      and actor_user_id = p_actor_user_id
    returning id into v_id;
    return jsonb_build_object('status', 'claimed', 'batchId', v_id);
  end if;

  insert into public.family_ping_batches (
    household_id, actor_user_id, idempotency_key, status, summary
  ) values (
    p_household_id, p_actor_user_id, v_key, 'claimed', '{}'::jsonb
  )
  returning id into v_id;

  return jsonb_build_object('status', 'claimed', 'batchId', v_id);
end;
$$;

revoke all on function public.claim_family_ping_batch(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_family_ping_batch(uuid, uuid, text) to service_role;

comment on table public.family_reminder_shares is
  'Explicit opt-in share of a scheduled_reminders row. shared_with_family alone does not grant access.';
comment on function public.claim_family_ping_batch(uuid, uuid, text) is
  'Service-role notify claim. Server-side 900s cooldown and 6/hour cap. Idempotency is scoped to household and actor. Authenticated EXECUTE is revoked.';
comment on function public.accept_family_household_invitation(text) is
  'Accepts one pending invite for the verified invited email. Expired invites are marked without raising, so the status change can commit. Active member permissions are preserved.';
