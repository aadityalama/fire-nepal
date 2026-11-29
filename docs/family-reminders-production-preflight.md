# Production preflight — Smart Family Reminders

**Project:** `mnxxcewvgnohsavojdzu` (existing FIRE Nepal Supabase)  
**Source:** PR [#111](https://github.com/aadityalama/fire-nepal/pull/111) commit **`62d6d15`**  
**Status:** Preflight packaged. **SQL not applied.** **PR not merged.** **Not deployed.**

## Hard exclusions

| Do NOT apply to production | Reason |
| --- | --- |
| `scripts/family-local-base-schema.sql` | Local-only stubs for disposable Auth/PostgREST tests |
| `scripts/family-household-security-harness.sql` | Disposable security harness |
| Any second Supabase project | You already have production |

## Migration pack (exact order)

Apply **only** these two files, in this order, via SQL Editor (one step at a time):

1. [`docs/sql/01_20261128110000_user_profiles_membership_write_protect.sql`](./sql/01_20261128110000_user_profiles_membership_write_protect.sql)  
2. [`docs/sql/02_20261128120000_family_household_reminders.sql`](./sql/02_20261128120000_family_household_reminders.sql)  

Canonical repo paths (same content as `62d6d15`):

1. `supabase/migrations/20261128110000_user_profiles_membership_write_protect.sql`  
2. `supabase/migrations/20261128120000_family_household_reminders.sql`  

Agent artifact copies + checksums: `/opt/cursor/artifacts/prod-preflight-62d6d15/`

| File | SHA256 |
| --- | --- |
| `01_…membership_write_protect.sql` | `ebfabca1285bc9caf2a93a5eb6ae8c6eaf9b386c732794f60ad9219b8df740d2` |
| `02_…family_household_reminders.sql` | `ed8043e2e943945f9d9e93a92fc3e617fcd347718baa47b6de82b7b6c7b28492` |

## Operator checklist (manual)

### 0) Backup
Dashboard → **Database → Backups**. Confirm a recent backup / PITR window before apply.

### 1) Read-only preflight
Run [`docs/sql/prod-preflight-readonly.sql`](./sql/prod-preflight-readonly.sql) in SQL Editor.  
Confirm:

- `user_profiles`, `profiles`, `scheduled_reminders` exist with required columns  
- `profiles_sync_user_profiles_membership` already present  
- **zero** `family_%` tables  
- **zero** family RPCs listed in the script  

### 2) Apply migration 1
Paste entire `01_…membership_write_protect.sql` → Run. Wait for success.

### 3) Apply migration 2
Paste entire `02_…family_household_reminders.sql` → Run. Wait for success.

### 4) Read-only verify
Run [`docs/sql/prod-post-migration-verify-readonly.sql`](./sql/prod-post-migration-verify-readonly.sql).

### 5) App smoke (after verify; still before merge if preferred)
Preview against production DB: Elite create household, non-Elite denied, personal reminders still work, admin membership write still works via service role.

## Compatibility assessment (repo + migration design)

| Flow | Impact |
| --- | --- |
| Signup / login | Compatible — new profile inserts forced to `free` for JWT `authenticated`; Auth unchanged |
| Profile updates (name etc.) | Compatible — non-membership columns still writable |
| Membership payments / admin `MembershipService` | Compatible — `service_role` bypasses protect; sync trigger still never-demotes |
| Smart Reminders (personal) | Compatible — own-row RLS preserved; shared SELECT policy is additive OR |
| Existing membership sync trigger | Preserved — `create or replace` keeps never-demote logic; EXECUTE revoked from anon/authenticated |
| Local base schema | **Not** part of production apply |

**Agent limitation:** this environment has **no** production DB credentials, so live read-only queries against `mnxxcewvgnohsavojdzu` could not be executed here. Your SQL Editor preflight (step 1) is the authoritative live check.

## Non-destructive rollback

[`docs/sql/prod-family-rollback-nondestructive.sql`](./sql/prod-family-rollback-nondestructive.sql)

- Drops family tables/RPCs only  
- Does **not** delete users, profiles, reminders, or payment rows  
- Keeps membership protect triggers by default (recommended)

## Waiting

Reply with **explicit approval** to apply these two SQL files to production. Until then: do not apply, do not merge #111, do not deploy.
