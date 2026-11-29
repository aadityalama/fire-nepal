#!/usr/bin/env bash
# Local-only apply + verify against Docker restore DB (MacBook).
# Does NOT touch production. Requires explicit CONFIRM=YES to apply DDL.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CONTAINER="${FIRENEPAL_DB_CONTAINER:-firenepal-local-db}"
DB="${FIRENEPAL_DB_NAME:-firenepal_restore}"
USER_ROLE="${FIRENEPAL_DB_USER:-supabase_admin}"
MIG_DIR="${FIRENEPAL_MIGRATIONS_DIR:-$HOME/FIRE-Nepal-Backups/migrations}"

psql_i() {
  docker exec -i "$CONTAINER" psql -U "$USER_ROLE" -d "$DB" -v ON_ERROR_STOP=1
}

echo "Container=$CONTAINER db=$DB user=$USER_ROLE"
echo "Migrations dir: $MIG_DIR"

# Prefer docs/sql pack from repo if MIG_DIR incomplete
pick() {
  local name="$1"
  if [[ -f "$MIG_DIR/$name" ]]; then echo "$MIG_DIR/$name"
  elif [[ -f "$ROOT/docs/sql/$name" ]]; then echo "$ROOT/docs/sql/$name"
  else echo "$ROOT/supabase/migrations/$name"
  fi
}

F0="$(pick 00_20261128105000_user_profiles_membership_access_flags_ensure.sql)"
# fallback to supabase path name
[[ -f "$F0" ]] || F0="$ROOT/supabase/migrations/20261128105000_user_profiles_membership_access_flags_ensure.sql"
F1="$(pick 01_20261128110000_user_profiles_membership_write_protect.sql)"
[[ -f "$F1" ]] || F1="$ROOT/supabase/migrations/20261128110000_user_profiles_membership_write_protect.sql"
F2="$(pick 02_20261128120000_family_household_reminders.sql)"
[[ -f "$F2" ]] || F2="$ROOT/supabase/migrations/20261128120000_family_household_reminders.sql"
PRE="$(pick prod-preflight-readonly.sql)"
POST="$(pick prod-post-migration-verify-readonly.sql)"

echo "=== SHA256 ==="
sha256sum "$F0" "$F1" "$F2" "$PRE" "$POST"

echo "=== PREFLIGHT (read-only) ==="
psql_i < "$PRE"

if [[ "${CONFIRM:-}" != "YES" ]]; then
  echo
  echo "DDL not applied. Re-run with CONFIRM=YES to apply migrations then post-verify + regression."
  echo "Example:"
  echo "  CONFIRM=YES $0"
  exit 0
fi

echo "=== APPLY 105000 ensure columns ==="
psql_i < "$F0"
echo "=== APPLY 110000 membership protect ==="
psql_i < "$F1"
echo "=== APPLY 120000 family households ==="
psql_i < "$F2"

echo "=== POST VERIFY ==="
psql_i < "$POST"

echo "=== REGRESSION (transactional rollback) ==="
psql_i < "$ROOT/scripts/firenepal-restore-regression.sql"

echo "DONE"
