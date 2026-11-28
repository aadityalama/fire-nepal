-- FIRE Nepal: multi-user Smart Family Reminder households
-- Explicit reminder shares only — shared_with_family boolean alone does NOT grant cross-account access.
-- Apply via versioned migration; do not run ad-hoc against production without approval.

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
  status text not null default 'completed' check (status in ('preview', 'completed', 'failed', 'rate_limited')),
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists family_ping_batches_household_created_idx
  on public.family_ping_batches (household_id, created_at desc);

create index if not exists family_ping_batches_actor_created_idx
  on public.family_ping_batches (actor_user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helper: active membership predicate
-- ---------------------------------------------------------------------------
create or replace function public.is_active_family_household_member(p_household_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.family_household_members m
    where m.household_id = p_household_id
      and m.user_id = p_user_id
      and m.status = 'active'
  );
$$;

revoke all on function public.is_active_family_household_member(uuid, uuid) from public;
grant execute on function public.is_active_family_household_member(uuid, uuid) to authenticated;
grant execute on function public.is_active_family_household_member(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Table grants (RLS still enforces row access for authenticated)
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on table public.family_households to authenticated;
grant select, insert, update, delete on table public.family_household_members to authenticated;
grant select, insert, update, delete on table public.family_household_invitations to authenticated;
grant select, insert, update, delete on table public.family_reminder_shares to authenticated;
grant select, update on table public.family_notifications to authenticated;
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

-- Households: members can read; owners manage
drop policy if exists family_households_select on public.family_households;
create policy family_households_select on public.family_households for select
  using (public.is_active_family_household_member(id, auth.uid()) or owner_user_id = auth.uid());

drop policy if exists family_households_insert on public.family_households;
create policy family_households_insert on public.family_households for insert
  with check (owner_user_id = auth.uid());

drop policy if exists family_households_update on public.family_households;
create policy family_households_update on public.family_households for update
  using (owner_user_id = auth.uid())
  with check (owner_user_id = auth.uid());

drop policy if exists family_households_delete on public.family_households;
create policy family_households_delete on public.family_households for delete
  using (owner_user_id = auth.uid());

-- Members: visible to household members; inserts/updates via owner (API may use service role for accept)
drop policy if exists family_household_members_select on public.family_household_members;
create policy family_household_members_select on public.family_household_members for select
  using (public.is_active_family_household_member(household_id, auth.uid()) or user_id = auth.uid());

drop policy if exists family_household_members_insert on public.family_household_members;
create policy family_household_members_insert on public.family_household_members for insert
  with check (
    exists (
      select 1 from public.family_households h
      where h.id = household_id and h.owner_user_id = auth.uid()
    )
    or user_id = auth.uid()
  );

drop policy if exists family_household_members_update on public.family_household_members;
create policy family_household_members_update on public.family_household_members for update
  using (
    exists (
      select 1 from public.family_households h
      where h.id = household_id and h.owner_user_id = auth.uid()
    )
    or user_id = auth.uid()
  );

-- Invitations: household members can list; owner creates/revokes; invitee can read pending by email match handled in API with service role
drop policy if exists family_household_invitations_select on public.family_household_invitations;
create policy family_household_invitations_select on public.family_household_invitations for select
  using (
    public.is_active_family_household_member(household_id, auth.uid())
    or invited_by = auth.uid()
  );

drop policy if exists family_household_invitations_insert on public.family_household_invitations;
create policy family_household_invitations_insert on public.family_household_invitations for insert
  with check (
    exists (
      select 1 from public.family_households h
      where h.id = household_id and h.owner_user_id = auth.uid()
    )
  );

drop policy if exists family_household_invitations_update on public.family_household_invitations;
create policy family_household_invitations_update on public.family_household_invitations for update
  using (
    exists (
      select 1 from public.family_households h
      where h.id = household_id and h.owner_user_id = auth.uid()
    )
  );

-- Reminder shares: household members can read active shares; owner (shared_by / household owner) manages
drop policy if exists family_reminder_shares_select on public.family_reminder_shares;
create policy family_reminder_shares_select on public.family_reminder_shares for select
  using (public.is_active_family_household_member(household_id, auth.uid()) or shared_by = auth.uid());

drop policy if exists family_reminder_shares_insert on public.family_reminder_shares;
create policy family_reminder_shares_insert on public.family_reminder_shares for insert
  with check (
    shared_by = auth.uid()
    and exists (
      select 1 from public.family_households h
      where h.id = household_id and h.owner_user_id = auth.uid()
    )
    and exists (
      select 1 from public.scheduled_reminders r
      where r.id = reminder_id and r.user_id = auth.uid()
    )
  );

drop policy if exists family_reminder_shares_update on public.family_reminder_shares;
create policy family_reminder_shares_update on public.family_reminder_shares for update
  using (shared_by = auth.uid() or exists (
    select 1 from public.family_households h
    where h.id = household_id and h.owner_user_id = auth.uid()
  ));

-- Notifications: recipient only
drop policy if exists family_notifications_select on public.family_notifications;
create policy family_notifications_select on public.family_notifications for select
  using (recipient_user_id = auth.uid());

drop policy if exists family_notifications_update on public.family_notifications;
create policy family_notifications_update on public.family_notifications for update
  using (recipient_user_id = auth.uid())
  with check (recipient_user_id = auth.uid());

-- Deliveries: visible if user owns the parent notification
drop policy if exists family_notification_deliveries_select on public.family_notification_deliveries;
create policy family_notification_deliveries_select on public.family_notification_deliveries for select
  using (
    exists (
      select 1 from public.family_notifications n
      where n.id = notification_id and n.recipient_user_id = auth.uid()
    )
  );

-- Ping batches: household members can read
drop policy if exists family_ping_batches_select on public.family_ping_batches;
create policy family_ping_batches_select on public.family_ping_batches for select
  using (public.is_active_family_household_member(household_id, auth.uid()) or actor_user_id = auth.uid());

comment on table public.family_reminder_shares is
  'Explicit opt-in share of a scheduled_reminders row to a household. shared_with_family alone does not grant access.';
comment on table public.family_ping_batches is
  'Manual Notify Family Members batches with idempotency and delivery summary.';

-- Refresh PostgREST schema cache so new tables are visible immediately.
notify pgrst, 'reload schema';
