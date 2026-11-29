#!/usr/bin/env bash
# Two-session checks on a disposable firenepal_sec_* database.
# Commits synthetic example.test rows, then deletes those rows.
# Does not contact production and refuses firenepal_restore.
set -euo pipefail

CONTAINER="${FIRENEPAL_DB_CONTAINER:-firenepal-local-db}"
DB="${FIRENEPAL_DB_NAME:-}"
USER_ROLE="${FIRENEPAL_DB_USER:-supabase_admin}"

die() {
  echo "ERROR: $*" >&2
  exit 1
}

case "$DB" in
  firenepal_sec_*) ;;
  *) die "Concurrency tests refuse database '$DB'. Use a firenepal_sec_* clone." ;;
esac

psql_cmd() {
  docker exec -i "$CONTAINER" psql -X -U "$USER_ROLE" -d "$DB" -v ON_ERROR_STOP=1 "$@"
}

OWNER=""
INVITEE=""
HH=""
TOKEN=""

cleanup() {
  if [[ -z "$OWNER" ]]; then
    return 0
  fi
  docker exec -i "$CONTAINER" psql -X -U "$USER_ROLE" -d "$DB" -v ON_ERROR_STOP=1 <<SQL
delete from public.family_ping_batches where household_id = '${HH}'::uuid;
delete from public.family_household_invitations where household_id = '${HH}'::uuid;
delete from public.family_household_members where household_id = '${HH}'::uuid;
delete from public.family_households where id = '${HH}'::uuid;
delete from public.profiles where id in ('${OWNER}'::uuid, '${INVITEE}'::uuid);
delete from public.user_profiles where id in ('${OWNER}'::uuid, '${INVITEE}'::uuid);
delete from auth.users where id in ('${OWNER}'::uuid, '${INVITEE}'::uuid);
SQL
}
trap cleanup EXIT

echo "=== Concurrency fixture ==="
psql_cmd <<'SQL'
delete from public.family_ping_batches
where actor_user_id in (select id from auth.users where email like 'conc-%@example.test');
delete from public.family_household_invitations
where household_id in (
  select id from public.family_households
  where owner_user_id in (select id from auth.users where email like 'conc-%@example.test')
);
delete from public.family_household_members
where user_id in (select id from auth.users where email like 'conc-%@example.test')
   or household_id in (
     select id from public.family_households
     where owner_user_id in (select id from auth.users where email like 'conc-%@example.test')
   );
delete from public.family_households
where owner_user_id in (select id from auth.users where email like 'conc-%@example.test');
delete from public.profiles
where id in (select id from auth.users where email like 'conc-%@example.test');
delete from public.user_profiles
where id in (select id from auth.users where email like 'conc-%@example.test');
delete from auth.users where email like 'conc-%@example.test';
insert into auth.users (id, email, email_confirmed_at)
select gen_random_uuid(),
       'conc-' || label || '-' || substr(gen_random_uuid()::text, 1, 8) || '@example.test',
       now()
from (values ('owner'), ('invitee')) as s(label);
SQL

OWNER="$(psql_cmd -tA -c "select id from auth.users where email like 'conc-owner-%@example.test' limit 1;")"
INVITEE="$(psql_cmd -tA -c "select id from auth.users where email like 'conc-invitee-%@example.test' limit 1;")"
[[ -n "$OWNER" && -n "$INVITEE" ]] || die "Concurrency fixture did not create users"

psql_cmd <<SQL
insert into public.profiles (id, plan_type)
values ('${OWNER}'::uuid, 'free'), ('${INVITEE}'::uuid, 'free')
on conflict (id) do nothing;
update public.user_profiles
set membership_plan = 'elite',
    membership_start = now() - interval '1 day',
    membership_expiry = now() + interval '30 days',
    membership_suspended_at = null,
    membership_archived_at = null
where id = '${OWNER}'::uuid;
insert into public.family_households (name, owner_user_id)
values ('Concurrency Household', '${OWNER}'::uuid)
returning id;
SQL

HH="$(psql_cmd -tA -c "select id from public.family_households where owner_user_id = '${OWNER}'::uuid;")"
[[ -n "$HH" ]] || die "Concurrency fixture did not create a household"

psql_cmd <<SQL
insert into public.family_household_members (
  household_id, user_id, role, can_view_shared, can_edit_shared, can_mark_paid, can_ping, status
) values (
  '${HH}'::uuid, '${OWNER}'::uuid, 'owner', true, true, true, true, 'active'
);
SQL

TOKEN="$(psql_cmd -tA -c "select encode(extensions.digest(extensions.gen_random_bytes(32), 'sha256'), 'hex');")"
INVITEE_EMAIL="$(psql_cmd -tA -c "select email from auth.users where id = '${INVITEE}'::uuid;")"

psql_cmd <<SQL
insert into public.family_household_invitations
  (household_id, email, invited_by, token_hash, status, expires_at)
values
  ('${HH}'::uuid, '${INVITEE_EMAIL}', '${OWNER}'::uuid, '${TOKEN}', 'pending', now() + interval '1 day');
SQL

accept_once() {
  local out="$1"
  psql_cmd >"$out" 2>&1 <<SQL
begin;
select set_config('request.jwt.claim.sub', '${INVITEE}', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', '${INVITEE}', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.accept_family_household_invitation('${TOKEN}');
commit;
SQL
}

echo "=== Parallel invitation accept ==="
set +e
accept_once /tmp/fn-accept-a.log &
pid_a=$!
accept_once /tmp/fn-accept-b.log &
pid_b=$!
wait "$pid_a"
status_a=$?
wait "$pid_b"
status_b=$?
set -e
echo "accept exits: $status_a $status_b"
ok_count="$(grep -h -e '"ok": true' -e '"ok" : true' /tmp/fn-accept-a.log /tmp/fn-accept-b.log | wc -l | tr -d ' ')"
members="$(psql_cmd -tA -c "select count(*) from public.family_household_members where household_id = '${HH}'::uuid and user_id = '${INVITEE}'::uuid and status = 'active';")"
[[ "$ok_count" == "1" ]] || die "Expected one successful invitation accept, saw $ok_count"
[[ "$members" == "1" ]] || die "Expected one active invitee membership, saw $members"
[[ $((status_a + status_b)) -gt 0 ]] || die "Both invitation accepts succeeded"

echo "=== Parallel same-key claim ==="
claim_once() {
  local out="$1"
  local key="$2"
  psql_cmd >"$out" 2>&1 <<SQL
select public.claim_family_ping_batch('${HH}'::uuid, '${OWNER}'::uuid, '${key}');
SQL
}
set +e
claim_once /tmp/fn-claim-a.log "same-key-01" &
pid_a=$!
claim_once /tmp/fn-claim-b.log "same-key-01" &
pid_b=$!
wait "$pid_a"; status_a=$?
wait "$pid_b"; status_b=$?
set -e
[[ "$status_a" == "0" && "$status_b" == "0" ]] || die "Same-key claims failed"
same_rows="$(psql_cmd -tA -c "select count(*) from public.family_ping_batches where household_id = '${HH}'::uuid and idempotency_key = 'same-key-01';")"
claimed_hits="$(grep -h -e '"status": "claimed"' -e '"status" : "claimed"' /tmp/fn-claim-a.log /tmp/fn-claim-b.log | wc -l | tr -d ' ')"
progress_hits="$(grep -h -e '"status": "in_progress"' -e '"status" : "in_progress"' /tmp/fn-claim-a.log /tmp/fn-claim-b.log | wc -l | tr -d ' ')"
[[ "$same_rows" == "1" ]] || die "Same-key claim inserted $same_rows rows"
[[ "$claimed_hits" == "1" && "$progress_hits" == "1" ]] || die "Same-key results claimed=$claimed_hits in_progress=$progress_hits"

echo "=== Parallel distinct-key claim is rate limited ==="
psql_cmd -c "update public.family_ping_batches set created_at = now() - interval '20 minutes' where household_id = '${HH}'::uuid;" >/dev/null
set +e
claim_once /tmp/fn-claim-c.log "dist-key-0001" &
pid_a=$!
claim_once /tmp/fn-claim-d.log "dist-key-0002" &
pid_b=$!
wait "$pid_a"; status_a=$?
wait "$pid_b"; status_b=$?
set -e
[[ "$status_a" == "0" && "$status_b" == "0" ]] || die "Distinct-key claims failed"
dist_rows="$(psql_cmd -tA -c "select count(*) from public.family_ping_batches where household_id = '${HH}'::uuid and idempotency_key in ('dist-key-0001', 'dist-key-0002');")"
limited_hits="$(grep -h -e '"status": "rate_limited"' -e '"status" : "rate_limited"' /tmp/fn-claim-c.log /tmp/fn-claim-d.log | wc -l | tr -d ' ')"
[[ "$dist_rows" == "1" ]] || die "Distinct-key race inserted $dist_rows rows"
[[ "$limited_hits" == "1" ]] || die "Expected one rate-limited distinct key, saw $limited_hits"

echo "CONCURRENCY_PASS invitee_members=$members same_key_rows=$same_rows distinct_key_rows=$dist_rows"
