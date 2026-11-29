-- FIRE Nepal local restore regression (firenepal_restore / Docker)
-- Runs entirely inside ONE transaction and ROLLS BACK — no lasting data changes.
-- Uses synthetic UUIDs only — does not print production emails or PII.
-- Prerequisites: migrations 105000 → 110000 → 120000 already applied.
--
-- Usage (MacBook):
--   docker exec -i firenepal-local-db \
--     psql -U supabase_admin -d firenepal_restore -v ON_ERROR_STOP=1 \
--     < scripts/firenepal-restore-regression.sql

\set ON_ERROR_STOP on

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pgcrypto;

begin;

create temporary table _reg (id serial, name text, ok boolean, detail text);

-- Synthetic users (never collide with real auth.users in practice)
-- Use random UUIDs stored in temp table
create temporary table _u (
  label text primary key,
  id uuid not null unique,
  email text not null,
  plan text not null
);

insert into _u (label, id, email, plan) values
  ('free', gen_random_uuid(), 'reg-free-' || gen_random_uuid()::text || '@example.test', 'free'),
  ('premium', gen_random_uuid(), 'reg-prem-' || gen_random_uuid()::text || '@example.test', 'premium'),
  ('elite', gen_random_uuid(), 'reg-elite-' || gen_random_uuid()::text || '@example.test', 'elite'),
  ('expired', gen_random_uuid(), 'reg-exp-' || gen_random_uuid()::text || '@example.test', 'elite'),
  ('suspended', gen_random_uuid(), 'reg-sus-' || gen_random_uuid()::text || '@example.test', 'elite'),
  ('archived', gen_random_uuid(), 'reg-arc-' || gen_random_uuid()::text || '@example.test', 'elite'),
  ('stranger', gen_random_uuid(), 'reg-str-' || gen_random_uuid()::text || '@example.test', 'free');

-- Insert into auth.users (GoTrue-compatible; synthetic emails only)
do $$
declare
  r record;
begin
  for r in select * from _u loop
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at
    ) values (
      '00000000-0000-0000-0000-000000000000',
      r.id,
      'authenticated',
      'authenticated',
      r.email,
      crypt('RegTest-Passw0rd!', gen_salt('bf')),
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{}'::jsonb,
      now(),
      now()
    ) on conflict (id) do nothing;
  end loop;
exception when undefined_column then
  -- Minimal fallback schemas
  for r in select * from _u loop
    insert into auth.users (id, email) values (r.id, r.email) on conflict (id) do nothing;
  end loop;
end $$;

-- Ensure profiles + user_profiles exist (signup path)
insert into public.user_profiles (id, membership_plan)
select id, 'free' from _u
on conflict (id) do nothing;

insert into public.profiles (id, plan_type)
select id, 'free' from _u
on conflict (id) do nothing;

-- Admin/service_role style entitlement setup (bypass protect via role)
reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claim.sub', '', true);

update public.user_profiles up
set
  membership_plan = u.plan,
  membership_start = case when u.plan = 'free' then null else now() - interval '30 days' end,
  membership_expiry = case
    when u.label = 'expired' then now() - interval '1 day'
    when u.plan = 'free' then null
    else now() + interval '30 days'
  end,
  membership_suspended_at = case when u.label = 'suspended' then now() else null end,
  membership_archived_at = case when u.label = 'archived' then now() else null end,
  updated_at = now()
from _u u
where up.id = u.id;

reset role;

-- Helper: act as authenticated user
create or replace function pg_temp.as_user(p_id uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
end;
$$;

-- 1) Unauthorized escalation blocked
do $$
declare
  v_free uuid;
  v_ok boolean := false;
begin
  select id into v_free from _u where label='free';
  perform pg_temp.as_user(v_free);
  begin
    update public.user_profiles set membership_plan='elite' where id=v_free;
  exception when insufficient_privilege or others then
    if sqlerrm ilike '%not user-writable%' or sqlstate = '42501' then
      v_ok := true;
    end if;
  end;
  reset role;
  insert into _reg(name, ok, detail) values
    ('unauthorized_membership_escalation_blocked', v_ok, coalesce(sqlerrm, 'ok'));
end $$;

-- 2) profiles.plan_type self-write blocked
do $$
declare
  v_free uuid;
  v_ok boolean := false;
begin
  select id into v_free from _u where label='free';
  perform pg_temp.as_user(v_free);
  begin
    update public.profiles set plan_type='premium' where id=v_free;
  exception when others then
    if sqlerrm ilike '%not user-writable%' or sqlstate = '42501' then
      v_ok := true;
    end if;
  end;
  reset role;
  insert into _reg(name, ok, detail) values
    ('profiles_plan_type_self_write_blocked', v_ok, 'blocked');
end $$;

-- 3) Normal profile non-entitlement update (full_name if column exists)
do $$
declare
  v_free uuid;
  v_ok boolean := true;
begin
  select id into v_free from _u where label='free';
  perform pg_temp.as_user(v_free);
  begin
    if exists (
      select 1 from information_schema.columns
      where table_schema='public' and table_name='user_profiles' and column_name='full_name'
    ) then
      update public.user_profiles set full_name = 'Regression Free User' where id = v_free;
    end if;
  exception when others then
    v_ok := false;
    insert into _reg(name, ok, detail) values ('normal_profile_update', false, sqlerrm);
    reset role;
    return;
  end;
  reset role;
  insert into _reg(name, ok, detail) values ('normal_profile_update', v_ok, 'ok');
end $$;

-- 4) Elite entitlement function matrix
do $$
declare
  r record;
  v_got boolean;
  v_expect boolean;
begin
  for r in select * from _u where label in ('free','premium','elite','expired','suspended','archived') loop
    reset role;
    set local role service_role;
    perform set_config('request.jwt.claim.role', 'service_role', true);
    select public.user_has_active_elite_entitlement(r.id) into v_got;
    v_expect := (r.label = 'elite');
    insert into _reg(name, ok, detail)
    values (
      'elite_entitlement_' || r.label,
      v_got is not distinct from v_expect,
      format('got=%s expect=%s', v_got, v_expect)
    );
  end loop;
  reset role;
end $$;

-- 5) Family create: elite ok, free denied, premium denied
do $$
declare
  v_elite uuid;
  v_free uuid;
  v_prem uuid;
  v_hh uuid;
  v_ok boolean;
begin
  select id into v_elite from _u where label='elite';
  select id into v_free from _u where label='free';
  select id into v_prem from _u where label='premium';

  perform pg_temp.as_user(v_elite);
  select id into v_hh from public.create_family_household('Regression HH');
  insert into _reg(name, ok, detail) values ('elite_create_household', v_hh is not null, coalesce(v_hh::text,'null'));

  v_ok := false;
  begin
    perform public.create_family_household('should fail free');
  exception when others then
    v_ok := sqlerrm ilike '%Elite%';
  end;
  -- still as elite from above — switch
  perform pg_temp.as_user(v_free);
  begin
    perform public.create_family_household('should fail free');
    v_ok := false;
  exception when others then
    v_ok := sqlerrm ilike '%Elite%';
  end;
  insert into _reg(name, ok, detail) values ('free_create_household_denied', v_ok, 'denied');

  v_ok := false;
  perform pg_temp.as_user(v_prem);
  begin
    perform public.create_family_household('should fail premium');
    v_ok := false;
  exception when others then
    v_ok := sqlerrm ilike '%Elite%';
  end;
  insert into _reg(name, ok, detail) values ('premium_create_household_denied', v_ok, 'denied');
  reset role;
end $$;

-- 6) Invite accept + stranger denied + personal reminder isolation
do $$
declare
  v_elite uuid;
  v_free uuid;
  v_str uuid;
  v_hh uuid;
  v_raw text := encode(gen_random_bytes(32), 'hex');
  v_hash text := encode(digest(v_raw, 'sha256'), 'hex');
  v_rem uuid;
  v_ok boolean;
begin
  select id into v_elite from _u where label='elite';
  select id into v_free from _u where label='free';
  select id into v_str from _u where label='stranger';
  select h.id into v_hh from public.family_households h where h.owner_user_id = v_elite limit 1;

  reset role;
  set local role service_role;
  perform set_config('request.jwt.claim.role', 'service_role', true);

  insert into public.family_household_invitations (
    household_id, email, invited_by, token_hash, status, expires_at
  ) values (
    v_hh, (select email from _u where label='free'), v_elite, v_hash, 'pending', now() + interval '1 day'
  );

  -- stranger cannot accept
  perform pg_temp.as_user(v_str);
  v_ok := false;
  begin
    perform public.accept_family_household_invitation(v_hash);
  exception when others then
    v_ok := true;
  end;
  insert into _reg(name, ok, detail) values ('stranger_invite_accept_denied', v_ok, 'denied');

  perform pg_temp.as_user(v_free);
  perform public.accept_family_household_invitation(v_hash);
  insert into _reg(name, ok, detail)
  select 'invite_accept_member',
    exists (
      select 1 from public.family_household_members
      where household_id=v_hh and user_id=v_free and status='active'
    ),
    'accepted';

  -- personal reminder for elite + share
  insert into public.scheduled_reminders (user_id, title, due_date, email, shared_with_family)
  values (v_elite, 'Reg shared bill', current_date + 3, 'x@example.test', true)
  returning id into v_rem;

  reset role;
  set local role service_role;
  perform set_config('request.jwt.claim.role', 'service_role', true);
  insert into public.family_reminder_shares (reminder_id, household_id, shared_by, can_mark_paid)
  values (v_rem, v_hh, v_elite, true);

  perform pg_temp.as_user(v_free);
  insert into _reg(name, ok, detail)
  select 'member_sees_shared_reminder',
    exists (select 1 from public.scheduled_reminders where id=v_rem),
    'shared select';

  perform pg_temp.as_user(v_str);
  insert into _reg(name, ok, detail)
  select 'stranger_cannot_see_shared_reminder',
    not exists (select 1 from public.scheduled_reminders where id=v_rem),
    'isolated';

  -- personal reminder still works for free user
  perform pg_temp.as_user(v_free);
  insert into public.scheduled_reminders (user_id, title, due_date, email)
  values (v_free, 'Personal only', current_date + 7, 'y@example.test');
  insert into _reg(name, ok, detail) values ('personal_reminder_insert', true, 'ok');

  reset role;
end $$;

-- 7) GUC cannot bypass protect for authenticated
do $$
declare
  v_free uuid;
  v_ok boolean := false;
begin
  select id into v_free from _u where label='free';
  perform pg_temp.as_user(v_free);
  perform set_config('fire_nepal.membership_write', '1', true);
  begin
    update public.user_profiles set membership_plan='elite' where id=v_free;
  exception when others then
    v_ok := sqlerrm ilike '%not user-writable%' or sqlstate='42501';
  end;
  reset role;
  insert into _reg(name, ok, detail) values ('guc_bypass_blocked_for_authenticated', v_ok, 'blocked');
end $$;

-- 8) Admin service_role upgrade/downgrade/suspend
do $$
declare
  v_free uuid;
begin
  select id into v_free from _u where label='free';
  reset role;
  set local role service_role;
  perform set_config('request.jwt.claim.role', 'service_role', true);
  update public.user_profiles
  set membership_plan='premium', membership_expiry=now()+interval '10 days',
      membership_suspended_at=null, membership_archived_at=null
  where id=v_free;
  insert into _reg(name, ok, detail)
  select 'admin_upgrade_premium', membership_plan='premium', membership_plan
  from public.user_profiles where id=v_free;

  update public.user_profiles set membership_suspended_at=now() where id=v_free;
  insert into _reg(name, ok, detail)
  select 'admin_suspend', membership_suspended_at is not null, 'suspended'
  from public.user_profiles where id=v_free;

  update public.user_profiles
  set membership_plan='free', membership_expiry=null, membership_suspended_at=null
  where id=v_free;
  insert into _reg(name, ok, detail)
  select 'admin_downgrade_free', membership_plan='free', membership_plan
  from public.user_profiles where id=v_free;
  reset role;
end $$;

-- Report (synthetic labels only)
select name, ok, detail from _reg order by id;

select
  count(*) filter (where ok) as passed,
  count(*) filter (where not ok) as failed,
  count(*) as total,
  case when bool_and(ok) then 'REGRESSION_PASS' else 'REGRESSION_FAIL' end as overall
from _reg;

-- Always roll back synthetic data
rollback;
