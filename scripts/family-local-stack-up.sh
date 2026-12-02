#!/usr/bin/env bash
# Start isolated local Auth + PostgREST + Postgres + Mailpit for Family Reminders.
# Never connects to production. Bind addresses are loopback / published local ports only.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STACK="${FAMILY_LOCAL_STACK_DIR:-/tmp/fire-nepal-family-local/stack}"
BINS="${FAMILY_LOCAL_BINS_DIR:-/tmp/family-bins}"
JWT_SECRET="${FAMILY_LOCAL_JWT_SECRET:-super-secret-jwt-token-with-at-least-32-characters-long}"

if ! command -v docker >/dev/null; then
  echo "Docker is required. Install docker.io + docker-compose-v2, then re-run."
  exit 1
fi

mkdir -p "$STACK" "$BINS"

if [[ ! -f "$STACK/docker-compose.yml" ]]; then
  cat >"$STACK/docker-compose.yml" <<'YAML'
services:
  db:
    image: public.ecr.aws/supabase/postgres:17.12.0.002
    container_name: family-local-db
    ports: ["54332:5432"]
    environment:
      POSTGRES_PASSWORD: postgres
    healthcheck:
      test: ["CMD", "pg_isready", "-U", "postgres"]
      interval: 5s
      timeout: 5s
      retries: 20
    volumes:
      - family_local_db:/var/lib/postgresql/data
  mail:
    image: public.ecr.aws/supabase/mailpit:v1.31.3
    container_name: family-local-mail
    ports: ["54324:8025", "1025:1025"]
volumes:
  family_local_db:
YAML
fi

(cd "$STACK" && docker compose up -d db mail)

echo "Waiting for Postgres..."
for i in $(seq 1 60); do
  if PGPASSWORD=postgres psql -h 127.0.0.1 -p 54332 -U postgres -d postgres -c 'select 1' >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

docker exec family-local-db psql -U supabase_admin -d postgres -c \
  "alter role authenticator with login password 'postgres'; alter role supabase_auth_admin with login password 'postgres';" \
  >/dev/null

if [[ ! -x "$BINS/postgrest" ]]; then
  curl -fsSL -o "$BINS/postgrest.tar.xz" \
    https://github.com/PostgREST/postgrest/releases/download/v12.2.12/postgrest-v12.2.12-linux-static-x86-64.tar.xz
  tar -xf "$BINS/postgrest.tar.xz" -C "$BINS"
  chmod +x "$BINS/postgrest"
fi
if [[ ! -x "$BINS/gotrue" && ! -x "$BINS/auth" ]]; then
  curl -fsSL -o "$BINS/auth.tar.xz" \
    https://github.com/supabase/auth/releases/download/v2.199.0/auth-v2.199.0-amd64.tar.xz
  tar -xf "$BINS/auth.tar.xz" -C "$BINS"
  [[ -f "$BINS/auth" ]] && ln -sf auth "$BINS/gotrue"
  chmod +x "$BINS/gotrue" "$BINS/auth" 2>/dev/null || true
fi

export API_EXTERNAL_URL=http://127.0.0.1:9999
export GOTRUE_API_HOST=0.0.0.0 GOTRUE_API_PORT=9999
export GOTRUE_DB_DRIVER=postgres
export GOTRUE_DB_DATABASE_URL='postgres://supabase_auth_admin:postgres@127.0.0.1:54332/postgres'
export GOTRUE_SITE_URL=http://127.0.0.1:3000 GOTRUE_URI_ALLOW_LIST='*'
export GOTRUE_DISABLE_SIGNUP=false
export GOTRUE_JWT_ADMIN_ROLES=service_role GOTRUE_JWT_AUD=authenticated
export GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_JWT_EXP=3600
export GOTRUE_JWT_SECRET="$JWT_SECRET"
export GOTRUE_EXTERNAL_EMAIL_ENABLED=true GOTRUE_MAILER_AUTOCONFIRM=true
export GOTRUE_SMTP_ADMIN_EMAIL=admin@example.com GOTRUE_SMTP_HOST=127.0.0.1 GOTRUE_SMTP_PORT=1025
export GOTRUE_SMTP_SENDER_NAME=FamilyLocal

"$BINS/gotrue" migrate

# Apply curated base + both product migrations
BASE="$ROOT/scripts/family-local-base-schema.sql"
if [[ ! -f "$BASE" ]]; then
  echo "Missing $BASE — copy from agent run or docs"
  exit 1
fi
PGPASSWORD=postgres psql -h 127.0.0.1 -p 54332 -U postgres -d postgres -v ON_ERROR_STOP=1 -f "$BASE"
PGPASSWORD=postgres psql -h 127.0.0.1 -p 54332 -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f "$ROOT/supabase/migrations/20261128110000_user_profiles_membership_write_protect.sql"
PGPASSWORD=postgres psql -h 127.0.0.1 -p 54332 -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f "$ROOT/supabase/migrations/20261128120000_family_household_reminders.sql"

cat >"$BINS/postgrest.conf" <<EOF
db-uri = "postgres://authenticator:postgres@127.0.0.1:54332/postgres"
db-schemas = "public"
db-anon-role = "anon"
db-extra-search-path = "public, extensions"
jwt-secret = "$JWT_SECRET"
server-port = 3001
EOF

echo "Start in separate terminals:"
echo "  $BINS/gotrue serve"
echo "  $BINS/postgrest $BINS/postgrest.conf"
echo "  node $ROOT/scripts/family-local-gateway.mjs"
echo "Then: npm run test:family-local-integration"
