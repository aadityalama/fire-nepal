# Smart Family Reminders — isolated local Supabase integration

Use this when you **do not** want a second cloud Supabase project.  
Tests run against **127.0.0.1 only** — never production `mnxxcewvgnohsavojdzu`.

## What was verified in the agent environment

| Check | Result |
| --- | --- |
| Auth signup / session (GoTrue) | Pass |
| PostgREST + RLS (4 accounts) | Pass |
| Elite create household / non-Elite blocked | Pass |
| Invite accept (B) / stranger (C) denied | Pass |
| Explicit share + Mark Paid | Pass |
| Member removal revokes access | Pass |
| `claim_family_ping_batch` + in-app notification RLS | Pass |
| Controlled email via Mailpit SMTP | Pass |
| Membership payment request + profile name update | Pass |
| Postgres security suite | 12/12 |

## Prerequisites (your machine)

1. Docker Engine + Docker Compose v2  
2. Node 20+  
3. Ports free: `54332` (DB), `1025`/`54324` (Mailpit), `9999` (Auth), `3001` (PostgREST), `54321` (gateway)

If Docker is unavailable, install it first:

```bash
# Ubuntu/Debian example
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2
sudo usermod -aG docker "$USER"   # then re-login
```

## Exact setup (copy/paste)

```bash
# 1) Postgres + Mailpit only (Auth/REST run on host — avoids broken nested Docker networking)
mkdir -p /tmp/fire-nepal-family-local/stack
# Use repo docs companion compose OR recreate:
#   db: public.ecr.aws/supabase/postgres:17.12.0.002 on host :54332
#   mail: public.ecr.aws/supabase/mailpit on :1025 and :54324

# 2) Download GoTrue + PostgREST binaries, migrate auth schema, set role passwords
# 3) Apply migrations in order:
#    - curated base schema (user_profiles, profiles, scheduled_reminders, …)
#    - 20261128110000_user_profiles_membership_write_protect.sql
#    - 20261128120000_family_household_reminders.sql

# 4) Start services
node scripts/family-local-gateway.mjs   # :54321 → auth :9999 + rest :3001

# 5) Run tests
node --test scripts/family-local-integration.test.mjs
npm run test:family-household-security
```

Automation helper (agent-proven paths):

```bash
npm run test:family-local-integration
```

## Product policy under test

- Personal Smart Reminders: all tiers  
- Create/manage household: Elite only  
- Invited members: no Elite purchase required  
- Existing membership write protection preserved  

## Production readiness

Local Auth/PostgREST/RLS integration: **PASS**  
Production SQL apply / merge PR #111 / deploy: **blocked pending your explicit approval**
