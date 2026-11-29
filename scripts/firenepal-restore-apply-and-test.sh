#!/usr/bin/env bash
# Local Docker restore only. Does not contact production.
# Default mode is read-only preflight. Persistent DDL requires CONFIRM=YES.
# macOS (Intel or Apple Silicon) and Bash 3.2+.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PACK="${FIRENEPAL_PACK_DIR:-$ROOT}"
CONTAINER="${FIRENEPAL_DB_CONTAINER:-firenepal-local-db}"
DB="${FIRENEPAL_DB_NAME:-firenepal_restore}"
USER_ROLE="${FIRENEPAL_DB_USER:-supabase_admin}"
MANIFEST="$PACK/docs/sql/SHA256SUMS"

sha256_file() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    echo "Neither shasum nor sha256sum is available." >&2
    exit 1
  fi
}

die() {
  echo "ERROR: $*" >&2
  exit 1
}

case "$DB" in
  postgres|template0|template1)
    die "Refusing database name $DB"
    ;;
  firenepal_restore|firenepal_sec_*)
    ;;
  *)
    die "Refusing database name $DB. Use firenepal_restore or a firenepal_sec_* clone."
    ;;
esac

[[ -f "$MANIFEST" ]] || die "Missing commit manifest $MANIFEST. Refusing to guess migration files."

required=(
  "supabase/migrations/20261128105000_user_profiles_membership_access_flags_ensure.sql"
  "supabase/migrations/20261128110000_user_profiles_membership_write_protect.sql"
  "supabase/migrations/20261128120000_family_household_reminders.sql"
  "docs/sql/00_20261128105000_user_profiles_membership_access_flags_ensure.sql"
  "docs/sql/01_20261128110000_user_profiles_membership_write_protect.sql"
  "docs/sql/02_20261128120000_family_household_reminders.sql"
  "docs/sql/prod-preflight-readonly.sql"
  "docs/sql/prod-post-migration-verify-readonly.sql"
  "docs/sql/prod-family-rollback-safe-feature.sql"
  "docs/sql/prod-family-reenable-feature.sql"
  "docs/sql/prod-family-rollback-destructive.sql"
  "scripts/firenepal-restore-regression.sql"
  "scripts/firenepal-restore-concurrency.sh"
  "scripts/firenepal-restore-apply-and-test.sh"
)

echo "=== SHA256 manifest ==="
while read -r expected path; do
  [[ -z "${expected:-}" || "$expected" == \#* ]] && continue
  file="$PACK/$path"
  [[ -f "$file" ]] || die "Manifest entry missing: $path"
  actual="$(sha256_file "$file")"
  if [[ "$actual" != "$expected" ]]; then
    echo "expected $expected" >&2
    echo "actual   $actual" >&2
    die "Hash mismatch for $path"
  fi
  echo "$actual  $path"
done < "$MANIFEST"

for path in "${required[@]}"; do
  grep -q "  ${path}$" "$MANIFEST" || die "Required file is not in the manifest: $path"
done

cmp -s \
  "$PACK/supabase/migrations/20261128105000_user_profiles_membership_access_flags_ensure.sql" \
  "$PACK/docs/sql/00_20261128105000_user_profiles_membership_access_flags_ensure.sql" \
  || die "Migration 00 docs copy is out of sync"
cmp -s \
  "$PACK/supabase/migrations/20261128110000_user_profiles_membership_write_protect.sql" \
  "$PACK/docs/sql/01_20261128110000_user_profiles_membership_write_protect.sql" \
  || die "Migration 01 docs copy is out of sync"
cmp -s \
  "$PACK/supabase/migrations/20261128120000_family_household_reminders.sql" \
  "$PACK/docs/sql/02_20261128120000_family_household_reminders.sql" \
  || die "Migration 02 docs copy is out of sync"

running="$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)"
network="$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$CONTAINER" 2>/dev/null || true)"
ports="$(docker inspect -f '{{json .NetworkSettings.Ports}}' "$CONTAINER" 2>/dev/null || true)"
bindings="$(docker inspect -f '{{json .HostConfig.PortBindings}}' "$CONTAINER" 2>/dev/null || true)"
[[ "$running" == "true" ]] || die "Container $CONTAINER is not running"
[[ "$network" == "none" ]] || die "Container network mode is $network, expected none"
[[ "$ports" == "{}" || "$ports" == "null" || "$ports" == "" ]] || die "Container has published ports: $ports"
[[ "$bindings" == "{}" || "$bindings" == "null" || "$bindings" == "map[]" || "$bindings" == "" ]] || die "Container has port bindings: $bindings"

psql_cmd() {
  docker exec -i "$CONTAINER" psql -X -U "$USER_ROLE" -d "$DB" -v ON_ERROR_STOP=1
}

render_sql() {
  local file="$1"
  local stage="${2:-before_00}"
  sed -e "s/__FIRE_NEPAL_STAGE__/${stage}/g" -e "s/__FIRE_NEPAL_DB__/${DB}/g" "$file"
}

echo "=== Database identity ==="
actual_db="$(docker exec -i "$CONTAINER" psql -X -U "$USER_ROLE" -d "$DB" -tA -c 'select current_database();')"
[[ "$actual_db" == "$DB" ]] || die "Connected to $actual_db, expected $DB"
[[ "$actual_db" != "postgres" ]] || die "Refusing database postgres"

echo "=== PREFLIGHT before Migration 00 ==="
{
  echo "begin read only;"
  render_sql "$PACK/docs/sql/prod-preflight-readonly.sql" before_00
  echo "commit;"
} | psql_cmd

if [[ "${CONFIRM:-}" != "YES" ]]; then
  echo
  echo "Read-only preflight finished. No DDL was applied."
  echo "Persistent apply requires CONFIRM=YES and this same pack directory."
  exit 0
fi

echo "=== Failure injection must roll back ==="
schema_marker() {
  docker exec -i "$CONTAINER" psql -X -U "$USER_ROLE" -d "$DB" -tA -c "select (to_regclass('public.family_households') is not null)::text || ',' || (exists (select 1 from information_schema.columns where table_schema='public' and table_name='user_profiles' and column_name='membership_suspended_at'))::text;"
}
schema_before="$(schema_marker)"
set +e
{
  echo "begin;"
  cat "$PACK/docs/sql/00_20261128105000_user_profiles_membership_access_flags_ensure.sql"
  cat "$PACK/docs/sql/01_20261128110000_user_profiles_membership_write_protect.sql"
  cat "$PACK/docs/sql/02_20261128120000_family_household_reminders.sql"
  echo "select 1/0;"
  echo "commit;"
} | psql_cmd
inject_status=$?
set -e
[[ "$inject_status" -ne 0 ]] || die "Failure injection committed"
schema_after="$(schema_marker)"
[[ "$schema_before" == "$schema_after" ]] || die "Failure injection left schema changes behind (before=$schema_before after=$schema_after)"

echo "=== Apply migrations atomically ==="
{
  echo "begin;"
  render_sql "$PACK/docs/sql/prod-preflight-readonly.sql" before_00
  cat "$PACK/docs/sql/00_20261128105000_user_profiles_membership_access_flags_ensure.sql"
  render_sql "$PACK/docs/sql/prod-preflight-readonly.sql" after_00
  cat "$PACK/docs/sql/01_20261128110000_user_profiles_membership_write_protect.sql"
  render_sql "$PACK/docs/sql/prod-preflight-readonly.sql" before_02
  cat "$PACK/docs/sql/02_20261128120000_family_household_reminders.sql"
  echo "commit;"
} | psql_cmd

echo "=== Post-migration verification ==="
{
  echo "begin read only;"
  render_sql "$PACK/docs/sql/prod-post-migration-verify-readonly.sql" before_00
  echo "commit;"
} | psql_cmd

echo "=== Idempotent re-apply ==="
{
  echo "begin;"
  cat "$PACK/docs/sql/00_20261128105000_user_profiles_membership_access_flags_ensure.sql"
  cat "$PACK/docs/sql/01_20261128110000_user_profiles_membership_write_protect.sql"
  cat "$PACK/docs/sql/02_20261128120000_family_household_reminders.sql"
  echo "commit;"
} | psql_cmd

echo "=== Cleared canonical flags survive migration 00 re-apply ==="
clear_id="$(uuidgen | tr '[:upper:]' '[:lower:]')"
{
  echo "begin;"
  cat <<SQL
insert into auth.users (id, email, email_confirmed_at)
values ('${clear_id}', 'backfill-clear-${clear_id}@example.test', now());
insert into public.profiles (id, plan_type, suspended_at, archived_at)
values ('${clear_id}', 'free', now(), now());
update public.user_profiles
set membership_suspended_at = null, membership_archived_at = null
where id = '${clear_id}';
SQL
  cat "$PACK/docs/sql/00_20261128105000_user_profiles_membership_access_flags_ensure.sql"
  cat <<SQL
do \$\$
declare
  v_sus timestamptz;
  v_arc timestamptz;
begin
  select membership_suspended_at, membership_archived_at
    into v_sus, v_arc
  from public.user_profiles
  where id = '${clear_id}';
  if not found then
    raise exception 'BACKFILL_CLEAR_FIXTURE_MISSING';
  end if;
  if v_sus is not null or v_arc is not null then
    raise exception 'BACKFILL_RESTORED_STALE_FLAGS';
  end if;
  if (select count(*) from fire_nepal_private.membership_flag_backfill_done) <> 1 then
    raise exception 'BACKFILL_MARKER_MISSING';
  end if;
  raise notice 'BACKFILL_CLEAR_OK';
end \$\$;
rollback;
SQL
} | psql_cmd

echo "=== Regression ==="
psql_cmd < "$PACK/scripts/firenepal-restore-regression.sql"

if [[ "$DB" == firenepal_sec_* ]]; then
  echo "=== Multi-session concurrency ==="
  FIRENEPAL_DB_CONTAINER="$CONTAINER" FIRENEPAL_DB_NAME="$DB" FIRENEPAL_DB_USER="$USER_ROLE" \
    bash "$PACK/scripts/firenepal-restore-concurrency.sh"
else
  echo "=== Multi-session concurrency skipped on $DB ==="
fi

echo "=== Safe rollback and re-enable (transaction rolled back) ==="
profiles_before="$(docker exec -i "$CONTAINER" psql -X -U "$USER_ROLE" -d "$DB" -tA -c 'select count(*) from public.user_profiles;')"
{
  echo "begin;"
  cat "$PACK/docs/sql/prod-family-rollback-safe-feature.sql"
  echo "do \$\$ begin"
  echo "  if fire_nepal_private.family_household_enabled() then"
  echo "    raise exception 'safe rollback left the feature enabled';"
  echo "  end if;"
  echo "  if has_function_privilege('authenticated', 'public.create_family_household(text)', 'EXECUTE') then"
  echo "    raise exception 'safe rollback left create_family_household executable';"
  echo "  end if;"
  echo "  if to_regclass('public.family_households') is null then"
  echo "    raise exception 'safe rollback dropped family data';"
  echo "  end if;"
  echo "  if (select count(*) from public.user_profiles) <> ${profiles_before} then"
  echo "    raise exception 'safe rollback changed user_profiles row count';"
  echo "  end if;"
  echo "end \$\$;"
  cat "$PACK/docs/sql/prod-family-reenable-feature.sql"
  echo "do \$\$ begin"
  echo "  if not fire_nepal_private.family_household_enabled() then"
  echo "    raise exception 're-enable left the feature disabled';"
  echo "  end if;"
  echo "  if not has_function_privilege('authenticated', 'public.create_family_household(text)', 'EXECUTE') then"
  echo "    raise exception 're-enable did not restore create_family_household';"
  echo "  end if;"
  echo "  if has_function_privilege('anon', 'public.create_family_household(text)', 'EXECUTE') then"
  echo "    raise exception 're-enable exposed create_family_household to anon';"
  echo "  end if;"
  echo "  if has_function_privilege('authenticated', 'public.claim_family_ping_batch(uuid,uuid,text)', 'EXECUTE') then"
  echo "    raise exception 're-enable exposed claim_family_ping_batch to authenticated';"
  echo "  end if;"
  echo "  if not has_function_privilege('service_role', 'public.claim_family_ping_batch(uuid,uuid,text)', 'EXECUTE') then"
  echo "    raise exception 're-enable did not restore service_role claim';"
  echo "  end if;"
  echo "  if to_regclass('public.user_profiles') is null or to_regclass('public.scheduled_reminders') is null then"
  echo "    raise exception 're-enable removed unrelated tables';"
  echo "  end if;"
  echo "  if (select count(*) from public.user_profiles) <> ${profiles_before} then"
  echo "    raise exception 're-enable changed user_profiles row count';"
  echo "  end if;"
  echo "end \$\$;"
  echo "rollback;"
} | psql_cmd

echo "=== Destructive rollback (transaction rolled back) ==="
{
  echo "begin;"
  profiles_before="$(docker exec -i "$CONTAINER" psql -X -U "$USER_ROLE" -d "$DB" -tA -c 'select count(*) from public.user_profiles;')"
  echo "select count(*) as profiles_before from public.user_profiles;"
  cat "$PACK/docs/sql/prod-family-rollback-destructive.sql"
  echo "do \$\$ begin"
  echo "  if to_regclass('public.family_households') is not null then"
  echo "    raise exception 'destructive rollback left family_households';"
  echo "  end if;"
  echo "  if to_regclass('public.user_profiles') is null or to_regclass('public.scheduled_reminders') is null then"
  echo "    raise exception 'destructive rollback removed unrelated tables';"
  echo "  end if;"
  echo "  if to_regprocedure('fire_nepal_private.user_profiles_protect_membership_columns()') is null then"
  echo "    raise exception 'destructive rollback removed membership protection';"
  echo "  end if;"
  echo "  if (select count(*) from public.user_profiles) <> ${profiles_before} then"
  echo "    raise exception 'destructive rollback changed user_profiles row count';"
  echo "  end if;"
  echo "end \$\$;"
  echo "rollback;"
} | psql_cmd

echo "=== Legacy rollback path must refuse ==="
set +e
psql_cmd < "$PACK/docs/sql/prod-family-rollback-nondestructive.sql"
legacy_status=$?
set -e
[[ "$legacy_status" -ne 0 ]] || die "Legacy rollback script did not refuse"

echo "DONE local verification on $DB. Production was not contacted."
