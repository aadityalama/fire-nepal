-- FIRE Nepal POST-MIGRATION verification. Read-only.
-- Does not NOTIFY, create temp tables, or modify data.
-- Raises POST_VERIFY_BLOCKER when a required object is missing or unsafe.
-- Placeholder __FIRE_NEPAL_DB__ is replaced by the local shell script.
-- psql does not interpolate variables inside dollar-quoted DO blocks.

do $post$
declare
  v_expected_db text := '__FIRE_NEPAL_DB__';
  v_blockers integer := 0;
  v_warnings integer := 0;
  v_passes integer := 0;
  v_sev text;
  v_detail text;
  v_count integer;
  v_definer boolean;
  v_config text;
  v_owner name;
  r record;
  v_tables text[] := array[
    'family_households',
    'family_household_members',
    'family_household_invitations',
    'family_reminder_shares',
    'family_notifications',
    'family_notification_deliveries',
    'family_ping_batches'
  ];
  v_table text;
begin
  if current_database() = 'postgres' or current_database() is distinct from v_expected_db then
    raise exception 'POST_VERIFY_BLOCKER database % expected %', current_database(), v_expected_db;
  end if;
  raise notice 'POST % | PASS | database=%', 'database_identity', current_database();
  v_passes := v_passes + 1;

  foreach v_table in array v_tables loop
    if to_regclass('public.' || v_table) is null then
      v_blockers := v_blockers + 1;
      raise notice 'POST % | BLOCKER | missing table %', 'family_table', v_table;
    else
      select c.relrowsecurity into v_definer
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = v_table;
      if not coalesce(v_definer, false) then
        v_blockers := v_blockers + 1;
        raise notice 'POST % | BLOCKER | RLS disabled on %', 'family_rls', v_table;
      else
        v_passes := v_passes + 1;
        raise notice 'POST % | PASS | RLS enabled on %', 'family_rls', v_table;
      end if;
    end if;
  end loop;

  select count(*) into v_count
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'family\_%' escape '\';
  if v_count <> 7 then
    v_blockers := v_blockers + 1;
    raise notice 'POST % | BLOCKER | family table count %', 'family_table_count', v_count;
  else
    v_passes := v_passes + 1;
    raise notice 'POST % | PASS | exactly 7 family tables', 'family_table_count';
  end if;

  for r in
    select *
    from (values
      ('user_profiles', 'membership_suspended_at', 'timestamp with time zone'),
      ('user_profiles', 'membership_archived_at', 'timestamp with time zone'),
      ('family_ping_batches', 'idempotency_key', 'text'),
      ('family_ping_batches', 'status', 'text'),
      ('family_household_members', 'can_ping', 'boolean'),
      ('family_household_invitations', 'token_hash', 'text')
    ) as c(tbl, col, typ)
  loop
    select count(*) into v_count
    from information_schema.columns
    where table_schema = 'public' and table_name = r.tbl
      and column_name = r.col and data_type = r.typ;
    if v_count <> 1 then
      v_blockers := v_blockers + 1;
      raise notice 'POST % | BLOCKER | missing or wrong type %.%', 'column', r.tbl, r.col;
    else
      v_passes := v_passes + 1;
      raise notice 'POST % | PASS | %.% %', 'column', r.tbl, r.col, r.typ;
    end if;
  end loop;

  for r in
    select *
    from (values
      ('user_profiles', 'user_profiles_protect_membership_columns'),
      ('profiles', 'profiles_protect_plan_columns'),
      ('profiles', 'profiles_sync_user_profiles_membership'),
      ('family_household_members', 'family_household_members_protect_privileges'),
      ('family_reminder_shares', 'family_reminder_shares_protect_identity'),
      ('family_household_invitations', 'family_household_invitations_require_manage'),
      ('family_reminder_shares', 'family_reminder_shares_require_manage')
    ) as t(tbl, tg)
  loop
    select t.tgenabled into v_sev
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = r.tbl and t.tgname = r.tg and not t.tgisinternal;
    if v_sev is null or v_sev = 'D' then
      v_blockers := v_blockers + 1;
      raise notice 'POST % | BLOCKER | trigger missing or disabled %.%', 'trigger', r.tbl, r.tg;
    else
      v_passes := v_passes + 1;
      raise notice 'POST % | PASS | trigger enabled %.%', 'trigger', r.tbl, r.tg;
    end if;
  end loop;

  for r in
    select *
    from (values
      ('public.user_has_active_elite_entitlement(uuid)', true),
      ('public.is_active_family_household_member(uuid,uuid)', true),
      ('public.is_family_household_owner(uuid,uuid)', true),
      ('public.create_family_household(text)', true),
      ('public.accept_family_household_invitation(text)', true),
      ('public.leave_family_household(uuid)', true),
      ('public.mark_family_notification_read(uuid)', true),
      ('public.claim_family_ping_batch(uuid,uuid,text)', true),
      ('fire_nepal_private.family_household_enabled()', true),
      ('fire_nepal_private.household_owner_access_mode(uuid)', true),
      ('public.family_household_access_mode(uuid)', true),
      ('fire_nepal_private.family_household_require_manage()', true),
      ('fire_nepal_private.family_reminder_shares_protect_identity()', true),
      ('fire_nepal_private.statement_is_trusted(boolean)', false),
      ('fire_nepal_private.user_profiles_protect_membership_columns()', false),
      ('fire_nepal_private.profiles_protect_plan_columns()', false),
      ('fire_nepal_private.sync_user_profiles_membership_from_profiles()', false),
      ('fire_nepal_private.family_household_members_protect_privileges()', false)
    ) as f(sig, definer)
  loop
    if to_regprocedure(r.sig) is null then
      v_blockers := v_blockers + 1;
      raise notice 'POST % | BLOCKER | missing function %', 'function', r.sig;
      continue;
    end if;
    select p.prosecdef,
           coalesce(array_to_string(p.proconfig, ','), ''),
           o.rolname
      into v_definer, v_config, v_owner
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_roles o on o.oid = p.proowner
    where p.oid = to_regprocedure(r.sig);
    if v_definer is distinct from r.definer
       or v_config not like '%search_path=pg_catalog, public%'
       and v_config not like '%search_path=pg_catalog%'
       or v_owner in ('anon', 'authenticated', 'authenticator') then
      v_blockers := v_blockers + 1;
      raise notice 'POST % | BLOCKER | % definer=% search_path=% owner=%', 'function_hardening', r.sig, v_definer, v_config, v_owner;
    else
      v_passes := v_passes + 1;
      raise notice 'POST % | PASS | % owner=%', 'function_hardening', r.sig, v_owner;
    end if;
  end loop;

  if to_regprocedure('public.claim_family_ping_batch(uuid,uuid,text,integer,integer)') is not null
     or to_regprocedure('public.sync_user_profiles_membership_from_profiles()') is not null
     or to_regprocedure('public.user_profiles_protect_membership_columns()') is not null then
    v_blockers := v_blockers + 1;
    raise notice 'POST % | BLOCKER | legacy public signature still present', 'legacy_function';
  else
    v_passes := v_passes + 1;
    raise notice 'POST % | PASS | legacy public signatures absent', 'legacy_function';
  end if;

  if has_function_privilege('anon', 'public.claim_family_ping_batch(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.claim_family_ping_batch(uuid,uuid,text)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.claim_family_ping_batch(uuid,uuid,text)', 'EXECUTE') then
    v_blockers := v_blockers + 1;
    raise notice 'POST % | BLOCKER | claim_family_ping_batch execute grants are wrong', 'claim_execute';
  else
    v_passes := v_passes + 1;
    raise notice 'POST % | PASS | claim_family_ping_batch is service_role only', 'claim_execute';
  end if;

  if has_function_privilege('anon', 'public.accept_family_household_invitation(text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.accept_family_household_invitation(text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.create_family_household(text)', 'EXECUTE') then
    v_blockers := v_blockers + 1;
    raise notice 'POST % | BLOCKER | household RPC grants are wrong', 'rpc_execute';
  else
    v_passes := v_passes + 1;
    raise notice 'POST % | PASS | household RPCs deny anon', 'rpc_execute';
  end if;

  foreach v_table in array v_tables loop
    select count(*) into v_count
    from information_schema.role_table_grants
    where table_schema = 'public' and table_name = v_table and grantee = 'anon';
    if v_count <> 0 then
      v_blockers := v_blockers + 1;
      raise notice 'POST % | BLOCKER | anon has privileges on %', 'anon_grant', v_table;
    else
      v_passes := v_passes + 1;
      raise notice 'POST % | PASS | anon has no privileges on %', 'anon_grant', v_table;
    end if;
  end loop;

  for r in
    select *
    from (values
      ('family_households', 'family_households_select'),
      ('family_household_members', 'family_household_members_select'),
      ('family_household_invitations', 'family_household_invitations_select'),
      ('family_reminder_shares', 'family_reminder_shares_select'),
      ('family_notifications', 'family_notifications_select'),
      ('family_notification_deliveries', 'family_notification_deliveries_select'),
      ('family_ping_batches', 'family_ping_batches_select'),
      ('scheduled_reminders', 'Members read explicitly shared reminders')
    ) as p(tbl, pol)
  loop
    select count(*) into v_count
    from pg_policy pol
    join pg_class c on c.oid = pol.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = r.tbl and pol.polname = r.pol;
    if v_count <> 1 then
      v_blockers := v_blockers + 1;
      raise notice 'POST % | BLOCKER | missing policy %.%', 'policy', r.tbl, r.pol;
    else
      v_passes := v_passes + 1;
      raise notice 'POST % | PASS | policy %.%', 'policy', r.tbl, r.pol;
    end if;
  end loop;

  select count(*) into v_count
  from pg_policy pol
  join pg_class c on c.oid = pol.polrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname like 'family\_%' escape '\'
    and pol.polname in (
      'family_households_insert',
      'family_households_update',
      'family_households_delete',
      'family_household_members_insert',
      'family_household_members_update',
      'family_household_invitations_insert',
      'family_reminder_shares_insert',
      'family_reminder_shares_update'
    );
  if v_count <> 0 then
    v_blockers := v_blockers + 1;
    raise notice 'POST % | BLOCKER | unsafe legacy family policies remain', 'legacy_policy';
  else
    v_passes := v_passes + 1;
    raise notice 'POST % | PASS | unsafe legacy family policies absent', 'legacy_policy';
  end if;

  select count(*) into v_count
  from pg_index i
  join pg_class c on c.oid = i.indexrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and not i.indisvalid;
  if v_count <> 0 then
    v_blockers := v_blockers + 1;
    raise notice 'POST % | BLOCKER | % invalid public indexes', 'indexes', v_count;
  else
    v_passes := v_passes + 1;
    raise notice 'POST % | PASS | no invalid public indexes', 'indexes';
  end if;

  select count(*) into v_count
  from pg_constraint con
  join pg_class c on c.oid = con.conrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and not con.convalidated;
  if v_count <> 0 then
    v_blockers := v_blockers + 1;
    raise notice 'POST % | BLOCKER | % unvalidated public constraints', 'constraints', v_count;
  else
    v_passes := v_passes + 1;
    raise notice 'POST % | PASS | no unvalidated public constraints', 'constraints';
  end if;

  select count(*) into v_count
  from public.user_profiles up
  where not exists (select 1 from auth.users u where u.id = up.id);
  if v_count <> 0 then
    v_warnings := v_warnings + 1;
    raise notice 'POST % | WARNING | orphan user_profiles=%', 'profile_integrity', v_count;
  else
    v_passes := v_passes + 1;
    raise notice 'POST % | PASS | no orphan user_profiles', 'profile_integrity';
  end if;

  if to_regclass('fire_nepal_private.membership_flag_backfill_done') is null then
    v_blockers := v_blockers + 1;
    raise notice 'POST % | BLOCKER | one-time membership flag backfill marker missing', 'backfill_marker';
  else
    select count(*) into v_count from fire_nepal_private.membership_flag_backfill_done;
    if v_count is distinct from 1 then
      v_blockers := v_blockers + 1;
      raise notice 'POST % | BLOCKER | backfill marker rows=%', 'backfill_marker', v_count;
    else
      v_passes := v_passes + 1;
      raise notice 'POST % | PASS | one-time membership flag backfill marker present', 'backfill_marker';
    end if;
  end if;

  select count(*) into v_count from public.family_households;
  if v_count <> 0 then
    v_warnings := v_warnings + 1;
    raise notice 'POST % | WARNING | unexpected family_households rows=%', 'family_data', v_count;
  else
    v_passes := v_passes + 1;
    raise notice 'POST % | PASS | no family household rows', 'family_data';
  end if;

  raise notice 'POST summary | blockers=% warnings=% passes=%', v_blockers, v_warnings, v_passes;
  if v_blockers > 0 then
    raise exception 'POST_VERIFY_BLOCKER blockers=%', v_blockers;
  end if;
  raise notice 'POST_VERIFY_OK';
end;
$post$;
