# Production / restore preflight — Smart Family Reminders

**Project:** `mnxxcewvgnohsavojdzu` (or local Docker restore `firenepal_restore`)  
**PR:** [#111](https://github.com/aadityalama/fire-nepal/pull/111) · branch `cursor/smart-family-reminders-9de3`  
**Tip commit:** pin to current branch tip before apply; verify `docs/sql/SHA256SUMS`  
**Status:** HOLD — awaiting successful local restore verification + explicit owner approval.

## Root cause (schema blocker)

Production `public.user_profiles` historically lacked:

- `membership_suspended_at`
- `membership_archived_at`

Those columns were introduced in repo migration `20260714120000` but were **not present** on the restored production backup.  
MembershipService already treated them as optional at read time; however the Family Elite gate + membership write-protect SQL **require** the columns. Applying `110000` alone against production restore fails / breaks sync.

**Fix:** additive ensure migration `20261128105000` before protect + family SQL.

## Hard exclusions

| Never apply to production / restore | Reason |
| --- | --- |
| `scripts/family-local-base-schema.sql` | Local disposable stubs only |
| `scripts/family-household-security-harness.sql` | Disposable security harness |

## Migration execution order (exact)

1. `docs/sql/00_20261128105000_user_profiles_membership_access_flags_ensure.sql`  
2. `docs/sql/01_20261128110000_user_profiles_membership_write_protect.sql`  
3. `docs/sql/02_20261128120000_family_household_reminders.sql`  

Canonical paths under `supabase/migrations/` use the same timestamps/filenames without the `00_`/`01_`/`02_` prefixes.

## Operator steps (local Docker restore on MacBook)

```bash
# 1) Read-only preflight
CONFIRM= \
  ./scripts/firenepal-restore-apply-and-test.sh
# or:
docker exec -i firenepal-local-db \
  psql -U supabase_admin -d firenepal_restore -v ON_ERROR_STOP=1 \
  < docs/sql/prod-preflight-readonly.sql

# 2) After BLOCKERs = 0 and you approve DDL:
CONFIRM=YES ./scripts/firenepal-restore-apply-and-test.sh
```

## Bypass / GUC model

- Entitlement writes blocked for JWT `authenticated` / `anon`.
- Legitimate writers: `service_role` (MembershipService) and migration roles (`postgres` / `supabase_admin` / `supabase_auth_admin`).
- Family `SECURITY DEFINER` RPCs (`create_family_household`, `accept_family_household_invitation`, `leave_family_household`) are trusted via owner-definer match when the DB role equals the function owner — identity args include named forms (`p_name text`, etc.).
- **No client-controlled GUC bypass.** `fire_nepal.membership_write` is not honored.

## Rollback

- Safe, data-preserving: `docs/sql/prod-family-rollback-safe-feature.sql`
- Re-enable: `docs/sql/prod-family-reenable-feature.sql`
- Destructive, separate approval and a verified backup: `docs/sql/prod-family-rollback-destructive.sql`

`docs/sql/prod-family-rollback-nondestructive.sql` now refuses to run. It previously dropped family tables.

## Waiting

Do not apply to production, merge #111, or deploy until local restore regression is green and you explicitly approve.
