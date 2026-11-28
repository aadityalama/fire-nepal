# Family household migration (manual apply)

**Do not apply automatically from CI or agents.** Preview currently shares the **production** Supabase project. Wait for explicit operator approval before running this SQL on production.

Security hardening details: `docs/family-household-permission-matrix.md`.

## Target project

| Item | Value |
| --- | --- |
| Project ref | `mnxxcewvgnohsavojdzu` |
| Dashboard | `https://supabase.com/dashboard/project/mnxxcewvgnohsavojdzu` |
| Project URL | `https://mnxxcewvgnohsavojdzu.supabase.co` |
| Environment | **Production** (same DB as `firenepal.com` / Vercel Preview) |
| Applied already? | **No** (Create Household failed with missing-table / schema-cache errors) |

Confirm the ref matches Vercel `NEXT_PUBLIC_SUPABASE_URL` for Production and Preview before applying.

## What this migration does / does not do

- Creates seven `family_*` tables + hardened RLS + least-privilege grants
- Adds SECURITY DEFINER RPCs: create household (Elite-gated), accept invite (atomic), leave, mark notification read
- Does **not** alter existing `scheduled_reminders` rows, personal reminder RLS, Resend, or cron
- Does **not** auto-share existing reminders
- Does **not** reset or drop unrelated FIRE Nepal data

## Staging / disposable verification (required before production)

Isolated Postgres security suite (no production credentials, no real email):

```bash
# Local disposable DB (example already used in agent CI-style verify)
sudo -u postgres psql -c "CREATE ROLE family_test LOGIN PASSWORD 'family_test' SUPERUSER;"
sudo -u postgres psql -c "CREATE DATABASE family_security_test OWNER family_test;"
node --test scripts/family-household-security.test.mjs
```

Expect 9/9 pass covering unauthorized join, privilege escalation, invite replay, Elite bypass, share isolation, notification tampering, removed-member reactivation, and anon denial.

## Production apply (after explicit approval)

1. Open SQL Editor for `mnxxcewvgnohsavojdzu` (verify ref in URL).
2. Paste and run **first**: `supabase/migrations/20261128110000_user_profiles_membership_write_protect.sql`
3. Paste and run **second**: `supabase/migrations/20261128120000_family_household_reminders.sql`
4. Run once each (in that order).
4. Verify:

```sql
select table_name
from information_schema.tables
where table_schema = 'public'
  and table_name in (
    'family_households',
    'family_household_members',
    'family_household_invitations',
    'family_reminder_shares',
    'family_notifications',
    'family_notification_deliveries',
    'family_ping_batches'
  )
order by table_name;
```

Expect 7 rows. Then `npm run db:verify:family-household` with production service-role credentials.

### Optional gated CLI

```bash
# Dry instructions only
npm run db:apply:family-household

CONFIRM_PRODUCTION_FAMILY_MIGRATION=YES npm run db:apply:family-household
npm run db:verify:family-household
```

## Rollback plan (production)

Prefer **forward-fix** if only grants/policies need tweaks (new corrective migration).

If a full rollback is required **before any real family data exists**:

```sql
begin;
drop function if exists public.mark_family_notification_read(uuid);
drop function if exists public.leave_family_household(uuid);
drop function if exists public.accept_family_household_invitation(text);
drop function if exists public.create_family_household(text);
drop function if exists public.is_family_household_owner(uuid, uuid);
drop function if exists public.is_active_family_household_member(uuid, uuid);
drop function if exists public.user_has_active_elite_entitlement(uuid);
drop function if exists public.family_reminder_shares_protect_identity() cascade;
drop function if exists public.family_household_members_protect_privileges() cascade;
drop table if exists public.family_ping_batches cascade;
drop table if exists public.family_notification_deliveries cascade;
drop table if exists public.family_notifications cascade;
drop table if exists public.family_reminder_shares cascade;
drop table if exists public.family_household_invitations cascade;
drop table if exists public.family_household_members cascade;
drop table if exists public.family_households cascade;
commit;
notify pgrst, 'reload schema';
```

**Do not run rollback** after households/shares exist without a data export plan. Personal `scheduled_reminders` are untouched by rollback.

## After apply — product checks

1. Elite owner: Create Family Household  
2. Invite + accept on a second account  
3. Share one reminder → Notify → in-app (+ email if Resend configured)  
4. Mark Paid / revoke share / remove member  
5. Non-member must not see household or private reminders  
6. Non-Elite must not create a household via API or PostgREST  
