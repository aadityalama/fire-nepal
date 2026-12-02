-- Local restore regression. One transaction, then ROLLBACK.
-- Synthetic example.test identities only. No production emails.
-- Requires migrations 00, 01, and 02 on the target database.
-- Exits non-zero when any assertion fails or the test count drifts.

\set ON_ERROR_STOP on

begin;

create extension if not exists pgcrypto with schema extensions;

create temporary table _reg (
  id serial primary key,
  name text not null unique,
  ok boolean not null,
  detail text not null
);
create temporary table _u (
  label text primary key,
  id uuid not null unique,
  email text not null,
  confirmed timestamptz
);

insert into _u (label, id, email, confirmed)
select label, gen_random_uuid(),
       'reg-' || label || '-' || substr(gen_random_uuid()::text, 1, 8) || '@example.test',
       case when label = 'unverified' then null else now() end
from (values
  ('free'), ('premium'), ('elite'), ('elite2'),
  ('expired'), ('suspended'), ('archived'),
  ('stranger'), ('unverified')
) as s(label);

grant all on table _reg, _u to authenticated, service_role, anon;
grant usage, select on all sequences in schema pg_temp to authenticated, service_role, anon;

create or replace function pg_temp.rec(p_name text, p_ok boolean, p_detail text)
returns void language plpgsql as $$
begin
  insert into _reg(name, ok, detail)
  values (p_name, p_ok, left(coalesce(p_detail, ''), 400));
end $$;

create or replace function pg_temp.reset_ctx()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
  execute 'reset role';
end $$;

create or replace function pg_temp.as_user(p_id uuid, p_role text default 'authenticated')
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_id::text, ''), true);
  perform set_config('request.jwt.claim.role', p_role, true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', coalesce(p_id::text, ''), 'role', p_role)::text,
    true
  );
  execute format('set local role %I', p_role);
end $$;

grant execute on function pg_temp.rec(text, boolean, text) to authenticated, service_role, anon;
grant execute on function pg_temp.reset_ctx() to authenticated, service_role, anon;
grant execute on function pg_temp.as_user(uuid, text) to authenticated, service_role, anon;

insert into auth.users (id, email, email_confirmed_at)
select id, email, confirmed from _u;

insert into public.profiles (id, plan_type)
select id, 'free' from _u
on conflict (id) do nothing;

-- MembershipService-shaped writes, as service_role.
select pg_temp.as_user(null, 'service_role');
update public.user_profiles up
set
  membership_plan = case
    when u.label in ('elite', 'elite2', 'expired', 'suspended', 'archived') then 'elite'
    when u.label = 'premium' then 'premium'
    else 'free'
  end,
  membership_start = case when u.label = 'free' then null else now() - interval '30 days' end,
  membership_expiry = case
    when u.label = 'expired' then now() - interval '1 day'
    when u.label in ('elite', 'elite2', 'suspended', 'archived') then now() + interval '30 days'
    when u.label = 'premium' then now() + interval '30 days'
    else null
  end,
  membership_suspended_at = case when u.label = 'suspended' then now() else null end,
  membership_archived_at = case when u.label = 'archived' then now() else null end
from _u u
where up.id = u.id;
select pg_temp.reset_ctx();

-- 1. Free and premium self-upgrade denied.
do $$
declare
  r record;
  v_plan text;
  v_ok boolean;
  v_detail text;
begin
  for r in select * from _u where label in ('free', 'premium') loop
    v_ok := false;
    v_detail := '';
    perform pg_temp.as_user(r.id, 'authenticated');
    begin
      update public.user_profiles set membership_plan = 'elite' where id = r.id;
      v_detail := 'update succeeded';
    exception when others then
      v_ok := sqlstate = '42501' and sqlerrm ilike '%not user-writable%';
      v_detail := sqlstate || ' ' || sqlerrm;
    end;
    perform pg_temp.reset_ctx();
    select membership_plan into v_plan from public.user_profiles where id = r.id;
    v_ok := v_ok and v_plan = r.label;
    perform pg_temp.rec(r.label || '_self_upgrade_denied', v_ok, v_detail || ' plan=' || coalesce(v_plan, 'null'));
  end loop;
end $$;

-- 2. Lifecycle update denial and forced insert defaults.
do $$
declare
  v_id uuid;
  v_plan text;
  v_expiry timestamptz;
  v_ok boolean := false;
  v_detail text := '';
begin
  select id into v_id from _u where label = 'free';
  perform pg_temp.as_user(v_id, 'authenticated');
  begin
    update public.user_profiles
    set membership_expiry = now() + interval '1 year',
        membership_suspended_at = now(),
        membership_archived_at = now(),
        membership_start = now()
    where id = v_id;
    v_detail := 'lifecycle update succeeded';
  exception when others then
    v_ok := sqlstate = '42501';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.reset_ctx();
  select membership_plan, membership_expiry into v_plan, v_expiry
  from public.user_profiles where id = v_id;
  v_ok := v_ok and v_plan = 'free' and v_expiry is null;
  perform pg_temp.rec('lifecycle_update_denied', v_ok, v_detail);
end $$;

-- 3. Normal user_profiles update.
do $$
declare
  v_id uuid;
  v_name text;
begin
  select id into v_id from _u where label = 'free';
  perform pg_temp.as_user(v_id, 'authenticated');
  update public.user_profiles set full_name = 'Regression Free User' where id = v_id;
  perform pg_temp.reset_ctx();
  select full_name into v_name from public.user_profiles where id = v_id;
  perform pg_temp.rec('normal_profile_update', v_name = 'Regression Free User', coalesce(v_name, 'null'));
exception when others then
  perform pg_temp.reset_ctx();
  perform pg_temp.rec('normal_profile_update', false, sqlerrm);
end $$;

-- 4. Profiles lifecycle denial when an update policy exists, plus a safe column update.
do $$
declare
  v_id uuid;
  v_plan text;
  v_active timestamptz;
  v_ok boolean := false;
  v_detail text := '';
begin
  select id into v_id from _u where label = 'free';
  execute 'drop policy if exists profiles_regression_update_own on public.profiles';
  execute $pol$
    create policy profiles_regression_update_own on public.profiles
    for update to authenticated
    using (id = auth.uid())
    with check (id = auth.uid())
  $pol$;
  perform pg_temp.as_user(v_id, 'authenticated');
  begin
    update public.profiles set plan_type = 'elite', expires_at = now() + interval '1 year' where id = v_id;
    v_detail := 'profiles lifecycle update succeeded';
  exception when others then
    v_ok := sqlstate = '42501' and sqlerrm ilike '%not user-writable%';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  update public.profiles set last_active_at = timestamptz '2026-01-15 00:00:00+00' where id = v_id;
  perform pg_temp.reset_ctx();
  select plan_type, last_active_at into v_plan, v_active from public.profiles where id = v_id;
  v_ok := v_ok and v_plan = 'free' and v_active = timestamptz '2026-01-15 00:00:00+00';
  perform pg_temp.rec('profiles_lifecycle_denied_safe_update', v_ok, v_detail || ' plan=' || coalesce(v_plan, 'null'));
  execute 'drop policy if exists profiles_regression_update_own on public.profiles';
exception when others then
  perform pg_temp.reset_ctx();
  execute 'drop policy if exists profiles_regression_update_own on public.profiles';
  perform pg_temp.rec('profiles_lifecycle_denied_safe_update', false, sqlerrm);
end $$;

-- 5. Untrusted profiles insert cannot persist an elite plan.
do $$
declare
  v_id uuid := gen_random_uuid();
  v_plan text;
  v_ok boolean := false;
  v_detail text := '';
begin
  insert into auth.users (id, email, email_confirmed_at)
  values (v_id, 'reg-insert-' || substr(v_id::text, 1, 8) || '@example.test', now());
  delete from public.profiles where id = v_id;
  execute 'drop policy if exists profiles_regression_insert_own on public.profiles';
  execute $pol$
    create policy profiles_regression_insert_own on public.profiles
    for insert to authenticated
    with check (id = auth.uid())
  $pol$;
  perform pg_temp.as_user(v_id, 'authenticated');
  insert into public.profiles (id, plan_type, expires_at, suspended_at, archived_at, membership_activated_at)
  values (v_id, 'elite', now() + interval '1 year', now(), now(), now());
  perform pg_temp.reset_ctx();
  select plan_type into v_plan from public.profiles where id = v_id;
  v_ok := v_plan = 'free' and not exists (
    select 1 from public.profiles
    where id = v_id and (expires_at is not null or suspended_at is not null or archived_at is not null)
  );
  v_detail := 'plan=' || coalesce(v_plan, 'null');
  perform pg_temp.rec('profiles_insert_lifecycle_forced_free', v_ok, v_detail);
  execute 'drop policy if exists profiles_regression_insert_own on public.profiles';
exception when others then
  perform pg_temp.reset_ctx();
  execute 'drop policy if exists profiles_regression_insert_own on public.profiles';
  perform pg_temp.rec('profiles_insert_lifecycle_forced_free', false, sqlstate || ' ' || sqlerrm);
end $$;

-- 6. Authorized admin upgrade, downgrade, renewal, suspend, restore.
do $$
declare
  v_id uuid;
  v_plan text;
  v_expiry timestamptz;
  v_sus timestamptz;
  v_arc timestamptz;
  v_before timestamptz;
begin
  select id into v_id from _u where label = 'free';
  perform pg_temp.as_user(null, 'service_role');
  update public.user_profiles
  set membership_plan = 'premium',
      membership_start = now() - interval '1 day',
      membership_expiry = now() + interval '10 days',
      membership_suspended_at = null,
      membership_archived_at = null
  where id = v_id;
  select membership_plan into v_plan from public.user_profiles where id = v_id;
  perform pg_temp.rec('admin_upgrade_premium', v_plan = 'premium', coalesce(v_plan, 'null'));

  update public.user_profiles
  set membership_plan = 'elite', membership_expiry = now() + interval '20 days'
  where id = v_id;
  select membership_plan into v_plan from public.user_profiles where id = v_id;
  perform pg_temp.rec('admin_upgrade_elite', v_plan = 'elite', coalesce(v_plan, 'null'));

  select membership_expiry into v_before from public.user_profiles where id = v_id;
  update public.user_profiles
  set membership_expiry = membership_expiry + interval '15 days'
  where id = v_id;
  select membership_expiry into v_expiry from public.user_profiles where id = v_id;
  perform pg_temp.rec('admin_renewal', v_expiry > v_before, 'extended');

  update public.user_profiles set membership_suspended_at = now() where id = v_id;
  select membership_suspended_at into v_sus from public.user_profiles where id = v_id;
  perform pg_temp.rec('admin_suspend', v_sus is not null, 'suspended');
  perform pg_temp.rec(
    'suspended_elite_not_active',
    public.user_has_active_elite_entitlement(v_id) = false,
    'gate'
  );
  update public.user_profiles set membership_suspended_at = null where id = v_id;
  perform pg_temp.rec(
    'admin_unsuspend',
    public.user_has_active_elite_entitlement(v_id) = true,
    'restored'
  );

  update public.user_profiles set membership_archived_at = now() where id = v_id;
  select membership_archived_at into v_arc from public.user_profiles where id = v_id;
  perform pg_temp.rec('admin_archive', v_arc is not null and public.user_has_active_elite_entitlement(v_id) = false, 'archived');
  update public.user_profiles set membership_archived_at = null where id = v_id;
  perform pg_temp.rec('admin_restore_archive', public.user_has_active_elite_entitlement(v_id) = true, 'restored');

  update public.profiles
  set plan_type = 'premium', expires_at = now() + interval '5 days', suspended_at = null, archived_at = null
  where id = v_id;
  select membership_plan, membership_expiry into v_plan, v_expiry from public.user_profiles where id = v_id;
  perform pg_temp.rec('trusted_sync_downgrade', v_plan = 'premium' and v_expiry is not null, coalesce(v_plan, 'null'));

  -- Trusted sync may copy elite onto the canonical row. Put canonical back to
  -- free while the legacy profile stays elite, then fire the sync trigger as
  -- the member. An ordinary lifecycle touch must not restore the revoked plan.
  update public.profiles
  set plan_type = 'elite', expires_at = now() + interval '30 days', suspended_at = null, archived_at = null
  where id = v_id;
  update public.user_profiles
  set membership_plan = 'free', membership_expiry = null, membership_start = null,
      membership_suspended_at = null, membership_archived_at = null
  where id = v_id;
  perform pg_temp.reset_ctx();
  execute 'drop policy if exists profiles_regression_update_own on public.profiles';
  execute $pol$
    create policy profiles_regression_update_own on public.profiles
    for update to authenticated
    using (id = auth.uid())
    with check (id = auth.uid())
  $pol$;
  perform pg_temp.as_user(v_id, 'authenticated');
  update public.profiles
  set plan_type = plan_type, last_active_at = timestamptz '2026-01-15'
  where id = v_id;
  perform pg_temp.reset_ctx();
  execute 'drop policy if exists profiles_regression_update_own on public.profiles';
  select membership_plan into v_plan from public.user_profiles where id = v_id;
  perform pg_temp.rec('stale_legacy_does_not_restore_elite', v_plan = 'free', coalesce(v_plan, 'null'));

  -- Section 6 mutates the free fixture. Restore every seeded entitlement
  -- before household and invitation tests.
  perform pg_temp.as_user(null, 'service_role');
  update public.profiles p
  set plan_type = 'free', membership_activated_at = null, expires_at = null,
      suspended_at = null, archived_at = null
  from _u u
  where p.id = u.id;
  update public.user_profiles up
  set
    membership_plan = case
      when u.label in ('elite', 'elite2', 'expired', 'suspended', 'archived') then 'elite'
      when u.label = 'premium' then 'premium'
      else 'free'
    end,
    membership_start = case when u.label = 'free' then null else now() - interval '30 days' end,
    membership_expiry = case
      when u.label = 'expired' then now() - interval '1 day'
      when u.label in ('elite', 'elite2', 'suspended', 'archived', 'premium') then now() + interval '30 days'
      else null
    end,
    membership_suspended_at = case when u.label = 'suspended' then now() else null end,
    membership_archived_at = case when u.label = 'archived' then now() else null end
  from _u u
  where up.id = u.id;
  perform pg_temp.reset_ctx();
exception when others then
  perform pg_temp.reset_ctx();
  perform pg_temp.rec('admin_workflow_exception', false, sqlerrm);
end $$;

-- 7. Entitlement matrix and canonical preservation.
do $$
declare
  r record;
  v_got boolean;
  v_expect boolean;
  v_sus timestamptz;
begin
  perform pg_temp.reset_ctx();
  perform pg_temp.as_user(null, 'service_role');
  for r in select * from _u where label in ('free', 'premium', 'elite', 'expired', 'suspended', 'archived') loop
    select public.user_has_active_elite_entitlement(r.id) into v_got;
    v_expect := r.label = 'elite';
    perform pg_temp.rec('elite_gate_' || r.label, v_got is not distinct from v_expect, format('got=%s', v_got));
  end loop;
  update public.user_profiles
  set membership_plan = 'elite', membership_expiry = null, membership_suspended_at = null, membership_archived_at = null
  where id = (select id from _u where label = 'elite2');
  perform pg_temp.rec(
    'null_expiry_elite_active',
    public.user_has_active_elite_entitlement((select id from _u where label = 'elite2')),
    'open-ended'
  );
  select membership_suspended_at into v_sus from public.user_profiles where id = (select id from _u where label = 'suspended');
  update public.user_profiles up
  set membership_suspended_at = coalesce(up.membership_suspended_at, p.suspended_at),
      membership_archived_at = coalesce(up.membership_archived_at, p.archived_at)
  from public.profiles p
  where p.id = up.id
    and up.id = (select id from _u where label = 'suspended')
    and (
      (up.membership_suspended_at is null and p.suspended_at is not null)
      or (up.membership_archived_at is null and p.archived_at is not null)
    );
  perform pg_temp.rec(
    'backfill_preserves_canonical_suspension',
    (select membership_suspended_at = v_sus from public.user_profiles where id = (select id from _u where label = 'suspended')),
    'canonical kept'
  );
  perform pg_temp.reset_ctx();
exception when others then
  perform pg_temp.reset_ctx();
  perform pg_temp.rec('entitlement_matrix_exception', false, sqlerrm);
end $$;

-- 8. GUC and unexpected role cannot grant Elite.
do $$
declare
  v_id uuid;
  v_ok boolean := false;
  v_detail text := '';
  v_plan text;
begin
  select id into v_id from _u where label = 'free';
  perform pg_temp.as_user(v_id, 'authenticated');
  perform set_config('fire_nepal.membership_write', '1', true);
  begin
    update public.user_profiles set membership_plan = 'elite' where id = v_id;
    v_detail := 'guc bypass succeeded';
  exception when others then
    v_ok := sqlstate = '42501';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.reset_ctx();
  select membership_plan into v_plan from public.user_profiles where id = v_id;
  perform pg_temp.rec('guc_membership_bypass_denied', v_ok and v_plan = 'free', v_detail);

  perform pg_temp.as_user(v_id, 'authenticated');
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
  v_ok := false;
  begin
    update public.user_profiles set membership_plan = 'elite' where id = v_id;
    v_detail := 'null jwt upgrade succeeded';
  exception when others then
    v_ok := sqlstate = '42501';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.reset_ctx();
  select membership_plan into v_plan from public.user_profiles where id = v_id;
  perform pg_temp.rec('null_jwt_authenticated_upgrade_denied', v_ok and v_plan = 'free', v_detail);
exception when others then
  perform pg_temp.reset_ctx();
  perform pg_temp.rec('guc_context_exception', false, sqlerrm);
end $$;

-- 9. Household creation, isolation, and member privilege protection.
do $$
declare
  v_elite uuid;
  v_elite2 uuid;
  v_free uuid;
  v_prem uuid;
  v_str uuid;
  v_hh uuid;
  v_hh2 uuid;
  v_ok boolean;
  v_detail text;
  v_seen integer;
begin
  select id into v_elite from _u where label = 'elite';
  select id into v_elite2 from _u where label = 'elite2';
  select id into v_free from _u where label = 'free';
  select id into v_prem from _u where label = 'premium';
  select id into v_str from _u where label = 'stranger';

  perform pg_temp.as_user(v_elite, 'authenticated');
  select id into v_hh from public.create_family_household('Regression Household');
  perform pg_temp.rec('elite_create_household', v_hh is not null, coalesce(v_hh::text, 'null'));
  v_ok := false;
  begin
    perform public.create_family_household('Second');
    v_detail := 'duplicate created';
  exception when others then
    v_ok := sqlstate = '23505';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('duplicate_household_denied', v_ok, v_detail);

  perform pg_temp.as_user(v_free, 'authenticated');
  v_ok := false;
  begin
    perform public.create_family_household('Free House');
    v_detail := 'free created';
  exception when others then
    v_ok := sqlstate = '42501' and sqlerrm ilike '%Elite%';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('free_create_household_denied', v_ok, v_detail);

  perform pg_temp.as_user(v_prem, 'authenticated');
  v_ok := false;
  begin
    perform public.create_family_household('Premium House');
    v_detail := 'premium created';
  exception when others then
    v_ok := sqlstate = '42501' and sqlerrm ilike '%Elite%';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('premium_create_household_denied', v_ok, v_detail);

  perform pg_temp.as_user(v_elite2, 'authenticated');
  select id into v_hh2 from public.create_family_household('Other Household');
  perform pg_temp.as_user(v_elite, 'authenticated');
  select count(*) into v_seen from public.family_households where id = v_hh2;
  perform pg_temp.rec('cross_household_isolation', v_seen = 0, 'seen=' || v_seen);

  perform pg_temp.as_user(null, 'anon');
  v_ok := false;
  begin
    perform count(*) from public.family_households;
    v_detail := 'anon select succeeded';
  exception when others then
    v_ok := sqlstate = '42501';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('anon_family_select_denied', v_ok, v_detail);

  perform pg_temp.reset_ctx();
  perform pg_temp.as_user(v_elite, 'authenticated');
  perform set_config('fire_nepal.family_member_write', '1', true);
  v_ok := false;
  begin
    update public.family_household_members
    set can_ping = false
    where household_id = v_hh and user_id = v_elite;
    v_detail := 'guc member update succeeded';
  exception when others then
    v_ok := sqlstate = '42501';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.reset_ctx();
  perform pg_temp.rec(
    'guc_member_privilege_bypass_denied',
    v_ok and exists (
      select 1 from public.family_household_members
      where household_id = v_hh and user_id = v_elite and role = 'owner' and can_ping = true
    ),
    v_detail
  );
exception when others then
  perform pg_temp.reset_ctx();
  perform pg_temp.rec('household_create_exception', false, sqlerrm);
end $$;

-- 10. Invitations, shares, and personal reminders.
do $$
declare
  v_elite uuid;
  v_free uuid;
  v_str uuid;
  v_unv uuid;
  v_hh uuid;
  v_hash text := encode(extensions.digest(extensions.gen_random_bytes(32), 'sha256'), 'hex');
  v_expired text := encode(extensions.digest(extensions.gen_random_bytes(32), 'sha256'), 'hex');
  v_revoked text := encode(extensions.digest(extensions.gen_random_bytes(32), 'sha256'), 'hex');
  v_second text := encode(extensions.digest(extensions.gen_random_bytes(32), 'sha256'), 'hex');
  v_removed text := encode(extensions.digest(extensions.gen_random_bytes(32), 'sha256'), 'hex');
  v_result jsonb;
  v_ok boolean;
  v_detail text;
  v_status text;
  v_view boolean;
  v_edit boolean;
  v_ping boolean;
  v_rem uuid;
  v_seen integer;
begin
  select id into v_elite from _u where label = 'elite';
  select id into v_free from _u where label = 'free';
  select id into v_str from _u where label = 'stranger';
  select id into v_unv from _u where label = 'unverified';
  select id into v_hh from public.family_households where owner_user_id = v_elite;

  perform pg_temp.as_user(null, 'service_role');
  insert into public.family_household_invitations
    (household_id, email, invited_by, token_hash, status, expires_at)
  values
    (v_hh, (select email from _u where label = 'free'), v_elite, v_hash, 'pending', now() + interval '1 day'),
    (v_hh, (select email from _u where label = 'stranger'), v_elite, v_expired, 'pending', now() - interval '1 minute'),
    (v_hh, (select email from _u where label = 'free'), v_elite, v_revoked, 'revoked', now() + interval '1 day'),
    (v_hh, (select email from _u where label = 'free'), v_elite, v_second, 'pending', now() + interval '2 days');
  update public.family_household_invitations set revoked_at = now() where token_hash = v_revoked;

  perform pg_temp.as_user(v_str, 'authenticated');
  v_ok := false;
  begin
    perform public.accept_family_household_invitation(v_hash);
    v_detail := 'wrong recipient accepted';
  exception when others then
    v_ok := sqlstate = '42501' and sqlerrm ilike '%invited email%';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('wrong_recipient_denied', v_ok, v_detail);

  perform pg_temp.as_user(v_unv, 'authenticated');
  v_ok := false;
  begin
    perform public.accept_family_household_invitation(v_hash);
    v_detail := 'unverified accepted';
  exception when others then
    v_ok := sqlstate = '42501' and sqlerrm ilike '%Verified email%';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('unverified_recipient_denied', v_ok, v_detail);

  perform pg_temp.as_user(v_str, 'authenticated');
  v_result := public.accept_family_household_invitation(v_expired);
  -- token_hash is revoked from authenticated. Read the persisted status as service_role.
  perform pg_temp.as_user(null, 'service_role');
  select status into v_status from public.family_household_invitations where token_hash = v_expired;
  perform pg_temp.rec(
    'expired_invitation_persisted',
    coalesce(v_result->>'code', '') = 'expired' and v_status = 'expired',
    coalesce(v_result::text, 'null')
  );

  perform pg_temp.as_user(v_free, 'authenticated');
  v_ok := false;
  begin
    perform public.accept_family_household_invitation(v_revoked);
    v_detail := 'revoked accepted';
  exception when others then
    v_ok := sqlstate = '42501' and sqlerrm ilike '%revoked%';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('revoked_invitation_denied', v_ok, v_detail);

  v_result := public.accept_family_household_invitation(v_hash);
  perform pg_temp.rec(
    'invitation_accept',
    coalesce(v_result->>'ok', '') = 'true'
      and v_result->>'householdId' = v_hh::text
      and exists (
        select 1 from public.family_household_members
        where household_id = v_hh and user_id = v_free and status = 'active' and role = 'member'
          and can_view_shared and not can_ping and not can_edit_shared
      ),
    coalesce(v_result::text, 'null')
  );

  perform pg_temp.as_user(null, 'service_role');
  update public.family_household_members
  set can_view_shared = true, can_edit_shared = true, can_mark_paid = false, can_ping = true
  where household_id = v_hh and user_id = v_free and role = 'member';
  perform pg_temp.as_user(v_free, 'authenticated');
  v_result := public.accept_family_household_invitation(v_second);
  select can_view_shared, can_edit_shared, can_ping
    into v_view, v_edit, v_ping
  from public.family_household_members
  where household_id = v_hh and user_id = v_free;
  perform pg_temp.rec(
    'active_member_permissions_preserved',
    coalesce(v_result->>'ok', '') = 'true' and v_view and v_edit and v_ping,
    format('view=%s edit=%s ping=%s', v_view, v_edit, v_ping)
  );

  v_ok := false;
  begin
    perform public.accept_family_household_invitation(v_hash);
    v_detail := 'replay accepted';
  exception when others then
    v_ok := sqlstate in ('P0002', '23505');
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('invitation_replay_denied', v_ok, v_detail);

  perform pg_temp.as_user(null, 'service_role');
  update public.family_household_members
  set status = 'removed', removed_at = now(), can_ping = true, can_edit_shared = true
  where household_id = v_hh and user_id = v_free;
  insert into public.family_household_invitations
    (household_id, email, invited_by, token_hash, status, expires_at)
  values
    (v_hh, (select email from _u where label = 'free'), v_elite, v_removed, 'pending', now() + interval '1 day');
  perform pg_temp.as_user(v_free, 'authenticated');
  v_result := public.accept_family_household_invitation(v_removed);
  perform pg_temp.rec(
    'removed_member_reactivated_without_privileges',
    coalesce(v_result->>'ok', '') = 'true'
      and exists (
        select 1 from public.family_household_members
        where household_id = v_hh and user_id = v_free and status = 'active'
          and role = 'member' and can_view_shared and not can_edit_shared and not can_ping
          and removed_at is null
      ),
    coalesce(v_result::text, 'null')
  );

  perform pg_temp.as_user(null, 'service_role');
  insert into public.scheduled_reminders (user_id, title, due_date, email, shared_with_family)
  values (v_elite, 'Reg shared bill', current_date + 3, 'shared@example.test', true)
  returning id into v_rem;
  insert into public.family_reminder_shares (reminder_id, household_id, shared_by, can_mark_paid, can_edit)
  values (v_rem, v_hh, v_elite, true, false);

  perform pg_temp.as_user(v_free, 'authenticated');
  select count(*) into v_seen from public.scheduled_reminders where id = v_rem;
  perform pg_temp.rec('member_sees_shared_reminder', v_seen = 1, 'seen=' || v_seen);

  perform pg_temp.as_user(null, 'service_role');
  update public.family_household_members set can_view_shared = false
  where household_id = v_hh and user_id = v_free;
  perform pg_temp.as_user(v_free, 'authenticated');
  select count(*) into v_seen from public.scheduled_reminders where id = v_rem;
  perform pg_temp.rec('missing_can_view_hides_share', v_seen = 0, 'seen=' || v_seen);

  perform pg_temp.as_user(null, 'service_role');
  update public.family_household_members set can_view_shared = true
  where household_id = v_hh and user_id = v_free;
  update public.family_reminder_shares set revoked_at = now() where reminder_id = v_rem;
  perform pg_temp.as_user(v_free, 'authenticated');
  select count(*) into v_seen from public.scheduled_reminders where id = v_rem;
  perform pg_temp.rec('revoked_share_hidden', v_seen = 0, 'seen=' || v_seen);

  perform pg_temp.as_user(v_str, 'authenticated');
  select count(*) into v_seen from public.scheduled_reminders where id = v_rem;
  perform pg_temp.rec('stranger_cannot_see_shared_reminder', v_seen = 0, 'seen=' || v_seen);

  perform pg_temp.as_user(v_free, 'authenticated');
  insert into public.scheduled_reminders (user_id, title, due_date, email)
  values (v_free, 'Personal only', current_date + 7, 'personal@example.test');
  select count(*) into v_seen
  from public.scheduled_reminders
  where user_id = v_free and title = 'Personal only';
  perform pg_temp.rec('personal_reminder_insert', v_seen = 1, 'seen=' || v_seen);
  perform pg_temp.as_user(v_str, 'authenticated');
  select count(*) into v_seen
  from public.scheduled_reminders
  where user_id = v_free and title = 'Personal only';
  perform pg_temp.rec('personal_reminder_hidden_from_stranger', v_seen = 0, 'seen=' || v_seen);

  perform pg_temp.as_user(v_free, 'authenticated');
  v_ok := false;
  begin
    update public.scheduled_reminders set title = 'hijack' where id = v_rem;
    get diagnostics v_seen = row_count;
    v_ok := v_seen = 0;
    v_detail := 'updated rows=' || v_seen;
  exception when others then
    v_ok := sqlstate = '42501';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('member_cannot_edit_shared_reminder', v_ok, v_detail);
  perform pg_temp.reset_ctx();
exception when others then
  perform pg_temp.reset_ctx();
  perform pg_temp.rec('invitation_block_exception', false, sqlstate || ' ' || sqlerrm);
end $$;

-- 11. Notify claim authorization and limits.
do $$
declare
  v_elite uuid;
  v_free uuid;
  v_str uuid;
  v_hh uuid;
  v_hh2 uuid;
  v_claim jsonb;
  v_ok boolean;
  v_detail text;
  v_rows integer;
  v_key text := 'reg-key-0001';
begin
  select id into v_elite from _u where label = 'elite';
  select id into v_free from _u where label = 'free';
  select id into v_str from _u where label = 'stranger';
  select id into v_hh from public.family_households where owner_user_id = v_elite;
  select id into v_hh2 from public.family_households where owner_user_id = (select id from _u where label = 'elite2');

  perform pg_temp.as_user(v_elite, 'authenticated');
  v_ok := false;
  begin
    perform public.claim_family_ping_batch(v_hh, v_elite, v_key);
    v_detail := 'authenticated claim succeeded';
  exception when others then
    v_ok := sqlstate = '42501';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('authenticated_claim_denied', v_ok, v_detail);

  perform pg_temp.as_user(null, 'anon');
  v_ok := false;
  begin
    perform public.claim_family_ping_batch(v_hh, v_elite, v_key);
    v_detail := 'anon claim succeeded';
  exception when others then
    v_ok := sqlstate = '42501';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('anon_claim_denied', v_ok, v_detail);

  perform pg_temp.as_user(null, 'service_role');
  v_ok := false;
  begin
    perform public.claim_family_ping_batch(v_hh, v_str, v_key);
    v_detail := 'stranger claim succeeded';
  exception when others then
    v_ok := sqlstate = '42501' and sqlerrm ilike '%membership%';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('non_member_claim_denied', v_ok, v_detail);

  update public.family_household_members
  set status = 'removed', removed_at = now()
  where household_id = v_hh and user_id = v_free;
  v_ok := false;
  begin
    perform public.claim_family_ping_batch(v_hh, v_free, 'removed-key-01');
    v_detail := 'removed claim succeeded';
  exception when others then
    v_ok := sqlstate = '42501';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('removed_member_claim_denied', v_ok, v_detail);

  update public.family_household_members
  set status = 'active', removed_at = null, can_ping = false, role = 'member'
  where household_id = v_hh and user_id = v_free;
  v_ok := false;
  begin
    perform public.claim_family_ping_batch(v_hh, v_free, 'noping-key-001');
    v_detail := 'no ping claim succeeded';
  exception when others then
    v_ok := sqlstate = '42501' and sqlerrm ilike '%Notify permission%';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('missing_can_ping_denied', v_ok, v_detail);

  v_claim := public.claim_family_ping_batch(v_hh2, (select id from _u where label = 'elite2'), v_key);
  perform pg_temp.rec(
    'idempotency_isolated_by_household',
    v_claim->>'status' = 'claimed',
    coalesce(v_claim::text, 'null')
  );
  v_claim := public.claim_family_ping_batch(v_hh, v_elite, v_key);
  perform pg_temp.rec(
    'same_key_other_household_does_not_disclose',
    v_claim->>'status' = 'claimed' and v_claim->>'batchId' is not null,
    coalesce(v_claim::text, 'null')
  );
  v_claim := public.claim_family_ping_batch(v_hh, v_elite, v_key);
  perform pg_temp.rec('duplicate_inflight_claim', v_claim->>'status' = 'in_progress', coalesce(v_claim::text, 'null'));

  update public.family_ping_batches
  set status = 'completed', in_app_sent = 2, email_sent = 1, email_failed = 0,
      summary = jsonb_build_object('secret', 'do-not-return')
  where household_id = v_hh and actor_user_id = v_elite and idempotency_key = v_key;
  v_claim := public.claim_family_ping_batch(v_hh, v_elite, v_key);
  perform pg_temp.rec(
    'duplicate_completed_hides_summary',
    v_claim->>'status' = 'duplicate'
      and v_claim->>'inAppSent' = '2'
      and v_claim ? 'summary' = false,
    coalesce(v_claim::text, 'null')
  );

  v_claim := public.claim_family_ping_batch(v_hh, v_elite, 'cooldown-key-01');
  select count(*) into v_rows
  from public.family_ping_batches
  where idempotency_key = 'cooldown-key-01';
  perform pg_temp.rec(
    'cooldown_does_not_insert_row',
    v_claim->>'status' = 'rate_limited' and v_rows = 0,
    coalesce(v_claim::text, 'null')
  );

  update public.family_ping_batches
  set created_at = now() - interval '20 minutes', status = 'completed'
  where household_id = v_hh and actor_user_id = v_elite and status = 'completed';
  insert into public.family_ping_batches (household_id, actor_user_id, idempotency_key, status, created_at)
  select v_hh, v_elite, 'hour-' || g, 'completed', now() - interval '20 minutes'
  from generate_series(1, 5) g;
  v_claim := public.claim_family_ping_batch(v_hh, v_elite, 'hour-limit-01');
  select count(*) into v_rows from public.family_ping_batches where idempotency_key = 'hour-limit-01';
  perform pg_temp.rec(
    'hourly_limit_enforced',
    v_claim->>'status' = 'rate_limited' and v_claim->>'error' ilike '%Hourly%' and v_rows = 0,
    coalesce(v_claim::text, 'null')
  );

  perform pg_temp.rec(
    'caller_controlled_limit_signature_absent',
    to_regprocedure('public.claim_family_ping_batch(uuid,uuid,text,integer,integer)') is null,
    '5-arg signature'
  );

  update public.family_ping_batches
  set status = 'failed', created_at = now() - interval '30 minutes'
  where household_id = v_hh2 and idempotency_key = v_key;
  v_claim := public.claim_family_ping_batch(v_hh2, (select id from _u where label = 'elite2'), v_key);
  perform pg_temp.rec('failed_batch_retry', v_claim->>'status' = 'claimed', coalesce(v_claim::text, 'null'));

  update public.family_ping_batches
  set status = 'completed', created_at = now() - interval '20 minutes'
  where household_id = v_hh2
    and actor_user_id = (select id from _u where label = 'elite2');
  insert into public.family_ping_batches (household_id, actor_user_id, idempotency_key, status, created_at)
  values (v_hh2, (select id from _u where label = 'elite2'), 'stale-key-0001', 'claimed', now() - interval '30 minutes');
  v_claim := public.claim_family_ping_batch(v_hh2, (select id from _u where label = 'elite2'), 'stale-key-0001');
  perform pg_temp.rec('stale_claim_recovered', v_claim->>'status' = 'claimed', coalesce(v_claim::text, 'null'));

  perform pg_temp.as_user(v_free, 'authenticated');
  v_ok := false;
  begin
    perform count(*) from public.family_ping_batches;
    select count(*) into v_rows from public.family_ping_batches;
    v_ok := v_rows = 0;
    v_detail := 'visible=' || v_rows;
  exception when others then
    v_ok := sqlstate = '42501';
    v_detail := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.rec('member_ping_summary_not_visible', v_ok, v_detail);
  perform pg_temp.reset_ctx();
exception when others then
  perform pg_temp.reset_ctx();
  perform pg_temp.rec('notify_block_exception', false, sqlstate || ' ' || sqlerrm);
end $$;

-- 12. Removed member cannot read the household share after removal.
do $$
declare
  v_free uuid;
  v_hh uuid;
  v_seen integer;
begin
  select id into v_free from _u where label = 'free';
  select id into v_hh from public.family_households where owner_user_id = (select id from _u where label = 'elite');
  perform pg_temp.as_user(null, 'service_role');
  update public.family_household_members
  set status = 'removed', removed_at = now()
  where household_id = v_hh and user_id = v_free;
  perform pg_temp.as_user(v_free, 'authenticated');
  select count(*) into v_seen from public.family_households where id = v_hh;
  perform pg_temp.rec('removed_member_loses_household_read', v_seen = 0, 'seen=' || v_seen);
  perform pg_temp.reset_ctx();
exception when others then
  perform pg_temp.reset_ctx();
  perform pg_temp.rec('removed_read_exception', false, sqlerrm);
end $$;

do $$
declare
  v_total integer;
  v_failed integer;
  v_expected integer := 64;
  r record;
begin
  select count(*), count(*) filter (where not ok) into v_total, v_failed from _reg;
  raise notice 'REGRESSION total=% failed=%', v_total, v_failed;
  for r in select name, detail from _reg where not ok order by name loop
    raise notice 'FAIL % :: %', r.name, r.detail;
  end loop;
  if v_total <> v_expected or v_failed <> 0 then
    raise exception 'REGRESSION_FAIL total=% failed=% expected=%', v_total, v_failed, v_expected;
  end if;
  raise notice 'REGRESSION_PASS';
end $$;

rollback;
