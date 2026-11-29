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
  idempotency_key text not null unique,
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
-- Helpers (SECURITY DEFINER, locked search_path)
-- ---------------------------------------------------------------------------

-- Elite entitlement from user_profiles SOT (mirrors accessPlan gate; product-approved Elite owner rule).
create or replace function public.user_has_active_elite_entitlement(p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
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
  -- Prevent arbitrary entitlement probes: only self (or service_role callers).
  if auth.role() = 'authenticated' and auth.uid() is distinct from p_user_id then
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
  if v_expiry is not null and v_expiry < now() then
    return false;
  end if;
  return true;
end;
$$;

revoke all on function public.user_has_active_elite_entitlement(uuid) from public;
grant execute on function public.user_has_active_elite_entitlement(uuid) to authenticated;
grant execute on function public.user_has_active_elite_entitlement(uuid) to service_role;

-- Active membership predicate — authenticated callers may only query their own user_id.
create or replace function public.is_active_family_household_member(p_household_id uuid, p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_household_id is null or p_user_id is null then
    return false;
  end if;
  if auth.role() = 'authenticated' and auth.uid() is distinct from p_user_id then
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

revoke all on function public.is_active_family_household_member(uuid, uuid) from public;
grant execute on function public.is_active_family_household_member(uuid, uuid) to authenticated;
grant execute on function public.is_active_family_household_member(uuid, uuid) to service_role;

create or replace function public.is_family_household_owner(p_household_id uuid, p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_household_id is null or p_user_id is null then
    return false;
  end if;
  if auth.role() = 'authenticated' and auth.uid() is distinct from p_user_id then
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

revoke all on function public.is_family_household_owner(uuid, uuid) from public;
grant execute on function public.is_family_household_owner(uuid, uuid) to authenticated;
grant execute on function public.is_family_household_owner(uuid, uuid) to service_role;

-- Atomic household + owner membership (Elite required at DB layer).
create or replace function public.create_family_household(p_name text)
returns public.family_households
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := nullif(trim(coalesce(p_name, '')), '');
  v_row public.family_households;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) > 120 then
    raise exception 'Household name is required (1-120 characters)' using errcode = '22023';
  end if;
  if not public.user_has_active_elite_entitlement(v_uid) then
    raise exception 'Elite membership required to create a family household' using errcode = '42501';
  end if;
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
end;
$$;

revoke all on function public.create_family_household(text) from public;
grant execute on function public.create_family_household(text) to authenticated;
grant execute on function public.create_family_household(text) to service_role;

-- Atomic invitation accept: validates email/token/expiry/status; single-use; FOR UPDATE.
create or replace function public.accept_family_household_invitation(p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_invite public.family_household_invitations%rowtype;
  v_member_id uuid;
  v_consumed text;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_token_hash is null or char_length(p_token_hash) < 32 then
    raise exception 'Invalid invitation token' using errcode = '22023';
  end if;

  select lower(coalesce(u.email, '')) into v_email
  from auth.users u
  where u.id = v_uid;
  if v_email is null or v_email = '' then
    raise exception 'Account email required' using errcode = '22023';
  end if;

  select *
  into v_invite
  from public.family_household_invitations i
  where i.token_hash = p_token_hash
  for update;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;
  if v_invite.status is distinct from 'pending' then
    raise exception 'Invitation is %', v_invite.status using errcode = '23505';
  end if;
  if v_invite.expires_at < now() then
    update public.family_household_invitations
      set status = 'expired'
      where id = v_invite.id and status = 'pending';
    raise exception 'Invitation expired' using errcode = '22023';
  end if;
  if lower(trim(v_invite.email)) is distinct from v_email then
    raise exception 'Sign in with the invited email address to accept' using errcode = '42501';
  end if;
  if not exists (select 1 from public.family_households h where h.id = v_invite.household_id) then
    raise exception 'Household not found' using errcode = 'P0002';
  end if;

  select m.id into v_member_id
  from public.family_household_members m
  where m.household_id = v_invite.household_id
    and m.user_id = v_uid
  for update;

  if v_member_id is not null then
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
    where id = v_member_id
      and role is distinct from 'owner';
  else
    insert into public.family_household_members (
      household_id, user_id, role,
      can_view_shared, can_edit_shared, can_mark_paid, can_ping, status
    ) values (
      v_invite.household_id, v_uid, 'member',
      true, false, true, false, 'active'
    );
  end if;

  -- Overwrite hash with unguessable single-use value (raw invite token never stored).
  v_consumed := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  update public.family_household_invitations
  set
    status = 'accepted',
    accepted_by = v_uid,
    accepted_at = now(),
    token_hash = v_consumed
  where id = v_invite.id
    and status = 'pending';

  if not found then
    raise exception 'Invitation already consumed' using errcode = '23505';
  end if;

  return v_invite.household_id;
end;
$$;

revoke all on function public.accept_family_household_invitation(text) from public;
grant execute on function public.accept_family_household_invitation(text) to authenticated;

-- Member self-leave only (cannot reactivate; cannot change privileges).
create or replace function public.leave_family_household(p_household_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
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
    and status = 'active';
end;
$$;

revoke all on function public.leave_family_household(uuid) from public;
grant execute on function public.leave_family_household(uuid) to authenticated;

-- Recipients may only set read_at on their own notifications.
create or replace function public.mark_family_notification_read(p_notification_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  update public.family_notifications
  set read_at = coalesce(read_at, now())
  where id = p_notification_id
    and recipient_user_id = v_uid;
  if not found then
    raise exception 'Notification not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.mark_family_notification_read(uuid) from public;
grant execute on function public.mark_family_notification_read(uuid) to authenticated;

-- Freeze share identity columns after insert.
create or replace function public.family_reminder_shares_protect_identity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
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

drop trigger if exists family_reminder_shares_protect_identity on public.family_reminder_shares;
create trigger family_reminder_shares_protect_identity
  before update on public.family_reminder_shares
  for each row
  execute function public.family_reminder_shares_protect_identity();

-- Freeze member identity / privilege columns against non-definer direct updates.
-- SECURITY DEFINER RPCs and service_role still pass (trigger runs as table owner in typical setups;
-- we allow updates only when session role is service_role OR current_user owns the function path
-- via a GUC set by our definer functions).
create or replace function public.family_household_members_protect_privileges()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bypass text := current_setting('fire_nepal.family_member_write', true);
begin
  if coalesce(v_bypass, '') = '1' then
    return new;
  end if;
  -- service_role (PostgREST) bypass for trusted server workflows
  if auth.role() = 'service_role' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.household_id is distinct from old.household_id
      or new.user_id is distinct from old.user_id
      or new.role is distinct from old.role
      or new.can_view_shared is distinct from old.can_view_shared
      or new.can_edit_shared is distinct from old.can_edit_shared
      or new.can_mark_paid is distinct from old.can_mark_paid
      or new.can_ping is distinct from old.can_ping
      or new.status is distinct from old.status
      or new.removed_at is distinct from old.removed_at then
      raise exception 'Member privilege fields are not directly updatable' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'INSERT' then
    if auth.role() is distinct from 'service_role' and coalesce(v_bypass, '') is distinct from '1' then
      raise exception 'Direct member inserts are not allowed' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists family_household_members_protect_privileges on public.family_household_members;
create trigger family_household_members_protect_privileges
  before insert or update on public.family_household_members
  for each row
  execute function public.family_household_members_protect_privileges();

-- Allow SECURITY DEFINER RPCs to write members by setting a transaction-local GUC.
create or replace function public.create_family_household(p_name text)
returns public.family_households
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := nullif(trim(coalesce(p_name, '')), '');
  v_row public.family_households;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) > 120 then
    raise exception 'Household name is required (1-120 characters)' using errcode = '22023';
  end if;
  if not public.user_has_active_elite_entitlement(v_uid) then
    raise exception 'Elite membership required to create a family household' using errcode = '42501';
  end if;
  if exists (select 1 from public.family_households h where h.owner_user_id = v_uid) then
    raise exception 'You already own a household' using errcode = '23505';
  end if;

  perform set_config('fire_nepal.family_member_write', '1', true);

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
end;
$$;

create or replace function public.accept_family_household_invitation(p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_invite public.family_household_invitations%rowtype;
  v_member public.family_household_members%rowtype;
  v_consumed text;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_token_hash is null or char_length(p_token_hash) < 32 then
    raise exception 'Invalid invitation token' using errcode = '22023';
  end if;

  select lower(coalesce(u.email, '')) into v_email
  from auth.users u
  where u.id = v_uid;
  if v_email is null or v_email = '' then
    raise exception 'Account email required' using errcode = '22023';
  end if;

  select *
  into v_invite
  from public.family_household_invitations i
  where i.token_hash = p_token_hash
  for update;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;
  if v_invite.status is distinct from 'pending' then
    raise exception 'Invitation is %', v_invite.status using errcode = '23505';
  end if;
  if v_invite.expires_at < now() then
    update public.family_household_invitations
      set status = 'expired'
      where id = v_invite.id and status = 'pending';
    raise exception 'Invitation expired' using errcode = '22023';
  end if;
  if lower(trim(v_invite.email)) is distinct from v_email then
    raise exception 'Sign in with the invited email address to accept' using errcode = '42501';
  end if;
  if not exists (select 1 from public.family_households h where h.id = v_invite.household_id) then
    raise exception 'Household not found' using errcode = 'P0002';
  end if;

  perform set_config('fire_nepal.family_member_write', '1', true);

  select * into v_member
  from public.family_household_members m
  where m.household_id = v_invite.household_id
    and m.user_id = v_uid
  for update;

  if found then
    if v_member.role = 'owner' then
      raise exception 'Owner membership cannot be altered via invitation' using errcode = '42501';
    end if;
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
    where id = v_member.id;
  else
    insert into public.family_household_members (
      household_id, user_id, role,
      can_view_shared, can_edit_shared, can_mark_paid, can_ping, status
    ) values (
      v_invite.household_id, v_uid, 'member',
      true, false, true, false, 'active'
    );
  end if;

  -- Overwrite hash with unguessable single-use value (raw invite token never stored).
  v_consumed := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  update public.family_household_invitations
  set
    status = 'accepted',
    accepted_by = v_uid,
    accepted_at = now(),
    token_hash = v_consumed
  where id = v_invite.id
    and status = 'pending';

  if not found then
    raise exception 'Invitation already consumed' using errcode = '23505';
  end if;

  return v_invite.household_id;
end;
$$;

create or replace function public.leave_family_household(p_household_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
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
  perform set_config('fire_nepal.family_member_write', '1', true);
  update public.family_household_members
  set status = 'removed', removed_at = now()
  where household_id = p_household_id
    and user_id = v_uid
    and status = 'active';
end;
$$;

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

-- Authenticated: SELECT only (mutations via RPCs or service_role server workflows)
grant select on table public.family_households to authenticated;
grant select on table public.family_household_members to authenticated;
grant select (
  id, household_id, email, invited_by, status, expires_at,
  accepted_by, accepted_at, revoked_at, created_at
) on table public.family_household_invitations to authenticated;
-- token_hash intentionally not granted to authenticated
grant select on table public.family_reminder_shares to authenticated;
grant select on table public.family_notifications to authenticated;
grant select on table public.family_notification_deliveries to authenticated;
grant select on table public.family_ping_batches to authenticated;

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


-- Households: active members / owner can read. No direct authenticated INSERT/UPDATE/DELETE.
drop policy if exists family_households_select on public.family_households;
create policy family_households_select on public.family_households for select
  to authenticated
  using (
    owner_user_id = auth.uid()
    or public.is_active_family_household_member(id, auth.uid())
  );

-- Members: visible to household peers or self (including removed self for transparency).
drop policy if exists family_household_members_select on public.family_household_members;
create policy family_household_members_select on public.family_household_members for select
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_active_family_household_member(household_id, auth.uid())
  );

-- Invitations: household members / inviter can list (token_hash not selectable via grants).
drop policy if exists family_household_invitations_select on public.family_household_invitations;
create policy family_household_invitations_select on public.family_household_invitations for select
  to authenticated
  using (
    invited_by = auth.uid()
    or public.is_active_family_household_member(household_id, auth.uid())
  );

-- Shares: active shares visible to members with can_view_shared; sharer can always see own rows.
drop policy if exists family_reminder_shares_select on public.family_reminder_shares;
create policy family_reminder_shares_select on public.family_reminder_shares for select
  to authenticated
  using (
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
  );

-- Reminder rows: members may SELECT (not UPDATE) reminders that are explicitly shared
-- to a household they actively belong to. Own-row policies remain OR'd with this.
drop policy if exists "Members read explicitly shared reminders" on public.scheduled_reminders;
create policy "Members read explicitly shared reminders"
  on public.scheduled_reminders for select
  to authenticated
  using (
    exists (
      select 1
      from public.family_reminder_shares s
      join public.family_household_members m
        on m.household_id = s.household_id
       and m.user_id = auth.uid()
       and m.status = 'active'
       and coalesce(m.can_view_shared, true) = true
      where s.reminder_id = scheduled_reminders.id
        and s.revoked_at is null
    )
  );

-- Notifications: recipient only; no direct UPDATE (use mark_family_notification_read).
drop policy if exists family_notifications_select on public.family_notifications;
create policy family_notifications_select on public.family_notifications for select
  to authenticated
  using (recipient_user_id = auth.uid());

drop policy if exists family_notifications_update on public.family_notifications;
-- intentionally no authenticated UPDATE policy

drop policy if exists family_notification_deliveries_select on public.family_notification_deliveries;
create policy family_notification_deliveries_select on public.family_notification_deliveries for select
  to authenticated
  using (
    exists (
      select 1 from public.family_notifications n
      where n.id = notification_id and n.recipient_user_id = auth.uid()
    )
  );

drop policy if exists family_ping_batches_select on public.family_ping_batches;
create policy family_ping_batches_select on public.family_ping_batches for select
  to authenticated
  using (
    actor_user_id = auth.uid()
    or public.is_active_family_household_member(household_id, auth.uid())
  );

-- Drop legacy permissive policies if re-applying on a dirty database.
drop policy if exists family_households_insert on public.family_households;
drop policy if exists family_households_update on public.family_households;
drop policy if exists family_households_delete on public.family_households;
drop policy if exists family_household_members_insert on public.family_household_members;
drop policy if exists family_household_members_update on public.family_household_members;
drop policy if exists family_household_invitations_insert on public.family_household_invitations;
drop policy if exists family_household_invitations_update on public.family_household_invitations;
drop policy if exists family_reminder_shares_insert on public.family_reminder_shares;
drop policy if exists family_reminder_shares_update on public.family_reminder_shares;

-- ---------------------------------------------------------------------------
-- Atomic notify claim: advisory lock + cooldown + hourly cap + idempotency
-- ---------------------------------------------------------------------------
create or replace function public.claim_family_ping_batch(
  p_household_id uuid,
  p_actor_user_id uuid,
  p_idempotency_key text,
  p_cooldown_seconds integer default 900,
  p_max_per_hour integer default 6
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text := left(trim(coalesce(p_idempotency_key, '')), 128);
  v_existing public.family_ping_batches%rowtype;
  v_last_at timestamptz;
  v_hour_count integer;
  v_remaining integer;
  v_id uuid;
  v_lock_key integer;
begin
  if p_household_id is null or p_actor_user_id is null then
    raise exception 'household and actor required' using errcode = '22023';
  end if;
  if v_key is null or v_key = '' then
    raise exception 'idempotencyKey required' using errcode = '22023';
  end if;

  -- Authenticated callers may only claim for themselves.
  if auth.role() = 'authenticated' and auth.uid() is distinct from p_actor_user_id then
    raise exception 'Cannot claim notify batch for another user' using errcode = '42501';
  end if;
  if auth.role() is distinct from 'service_role' and auth.role() is distinct from 'authenticated' then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Serialize concurrent claims per household+actor (namespaced advisory lock).
  v_lock_key := hashtext(p_household_id::text || ':' || p_actor_user_id::text);
  perform pg_advisory_xact_lock(911281200, v_lock_key);

  select * into v_existing
  from public.family_ping_batches b
  where b.idempotency_key = v_key;

  if found then
    if v_existing.status = 'completed' then
      return jsonb_build_object(
        'status', 'duplicate',
        'batchId', v_existing.id,
        'inAppSent', v_existing.in_app_sent,
        'emailSent', v_existing.email_sent,
        'emailFailed', v_existing.email_failed,
        'summary', coalesce(v_existing.summary, '{}'::jsonb)
      );
    end if;
    if v_existing.status in ('claimed', 'preview') then
      return jsonb_build_object('status', 'in_progress', 'batchId', v_existing.id);
    end if;
    if v_existing.status = 'rate_limited' then
      return jsonb_build_object(
        'status', 'rate_limited',
        'batchId', v_existing.id,
        'error', coalesce(v_existing.summary ->> 'error', 'Rate limited')
      );
    end if;
  end if;

  select b.created_at into v_last_at
  from public.family_ping_batches b
  where b.household_id = p_household_id
    and b.actor_user_id = p_actor_user_id
    and b.status = 'completed'
    and b.created_at >= now() - make_interval(secs => greatest(p_cooldown_seconds, 0))
  order by b.created_at desc
  limit 1;

  if v_last_at is not null then
    v_remaining := greatest(
      0,
      p_cooldown_seconds - floor(extract(epoch from (now() - v_last_at)))::integer
    );
    insert into public.family_ping_batches (
      household_id, actor_user_id, idempotency_key, status, summary
    ) values (
      p_household_id, p_actor_user_id, v_key, 'rate_limited',
      jsonb_build_object('error', format('Please wait %ss before notifying family again', v_remaining), 'cooldown', v_remaining)
    )
    on conflict (idempotency_key) do nothing
    returning id into v_id;
    return jsonb_build_object(
      'status', 'rate_limited',
      'batchId', v_id,
      'cooldown', v_remaining,
      'error', format('Please wait %ss before notifying family again', v_remaining)
    );
  end if;

  select count(*)::integer into v_hour_count
  from public.family_ping_batches b
  where b.household_id = p_household_id
    and b.actor_user_id = p_actor_user_id
    and b.status = 'completed'
    and b.created_at >= now() - interval '1 hour';

  if v_hour_count >= p_max_per_hour then
    insert into public.family_ping_batches (
      household_id, actor_user_id, idempotency_key, status, summary
    ) values (
      p_household_id, p_actor_user_id, v_key, 'rate_limited',
      jsonb_build_object('error', 'Hourly family notify limit reached')
    )
    on conflict (idempotency_key) do nothing
    returning id into v_id;
    return jsonb_build_object(
      'status', 'rate_limited',
      'batchId', v_id,
      'error', 'Hourly family notify limit reached'
    );
  end if;

  insert into public.family_ping_batches (
    household_id, actor_user_id, idempotency_key, status, summary
  ) values (
    p_household_id, p_actor_user_id, v_key, 'claimed', '{}'::jsonb
  )
  on conflict (idempotency_key) do nothing
  returning id into v_id;

  if v_id is null then
    select * into v_existing from public.family_ping_batches where idempotency_key = v_key;
    return jsonb_build_object('status', 'in_progress', 'batchId', v_existing.id);
  end if;

  return jsonb_build_object('status', 'claimed', 'batchId', v_id);
end;
$$;

revoke all on function public.claim_family_ping_batch(uuid, uuid, text, integer, integer) from public;
grant execute on function public.claim_family_ping_batch(uuid, uuid, text, integer, integer) to authenticated;
grant execute on function public.claim_family_ping_batch(uuid, uuid, text, integer, integer) to service_role;

comment on table public.family_reminder_shares is
  'Explicit opt-in share of a scheduled_reminders row to a household. shared_with_family alone does not grant access.';
comment on table public.family_ping_batches is
  'Manual Notify Family Members batches with idempotency and delivery summary.';
comment on function public.create_family_household(text) is
  'Creates household + owner membership atomically. Enforces active Elite entitlement from user_profiles.';
comment on function public.accept_family_household_invitation(text) is
  'Atomically accepts a pending invite by token hash with FOR UPDATE; single-use consumption.';
comment on function public.claim_family_ping_batch(uuid, uuid, text, integer, integer) is
  'Atomically claims a notify batch with advisory lock, cooldown, hourly cap, and idempotency.';

notify pgrst, 'reload schema';
