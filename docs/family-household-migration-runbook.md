# Family household migration (manual apply)

**Do not apply automatically from CI or agents.** Preview currently shares the **production** Supabase project. Wait for explicit operator approval before running this SQL on production.

## Target project

| Item | Value |
| --- | --- |
| Project ref (canonical in repo apply scripts) | `mnxxcewvgnohsavojdzu` |
| Dashboard URL | `https://supabase.com/dashboard/project/mnxxcewvgnohsavojdzu` |
| Project URL | `https://mnxxcewvgnohsavojdzu.supabase.co` |
| Environment | **Production** (same DB used by `firenepal.com` and Vercel Preview for this app — no isolated staging project is configured in-repo) |

Confirm the ref matches **Vercel → fire-nepal → Settings → Environment Variables → `NEXT_PUBLIC_SUPABASE_URL`** for both Production and Preview before applying.

## What this migration does / does not do

- Creates seven tables: `family_households`, `family_household_members`, `family_household_invitations`, `family_reminder_shares`, `family_notifications`, `family_notification_deliveries`, `family_ping_batches`
- Adds helper `is_active_family_household_member`, RLS policies, indexes, grants
- Does **not** alter `scheduled_reminders` rows, RLS, Resend, or cron
- Does **not** auto-share existing reminders (shares are opt-in via `family_reminder_shares`)
- Does **not** reset or drop existing FIRE Nepal data

## Manual apply (Supabase SQL Editor) — after approval

1. Open the dashboard for project `mnxxcewvgnohsavojdzu` (verify the ref in the URL).
2. Go to **SQL Editor → New query**.
3. Paste the **entire** contents of:
   `supabase/migrations/20261128120000_family_household_reminders.sql`
4. Run the query once. Expect success with no row-destructive statements.
5. Optionally record the migration in Supabase migration history if you use CLI tracking (`supabase migration repair` / `db push` — only if that is your normal ops process).
6. Run the verification query below.

### Verification query (read-only)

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

Expect **7** rows. Then:

```sql
select relname, relrowsecurity
from pg_class
where relname like 'family_%'
  and relnamespace = 'public'::regnamespace
order by relname;
```

Expect `relrowsecurity = true` for all seven tables.

### Privacy smoke (read-only)

```sql
-- Existing reminders must remain private unless an explicit share row exists.
select count(*) as active_shares from public.family_reminder_shares where revoked_at is null;
-- Fresh migrate: expect 0. Non-zero only after users opt in.
```

## Optional CLI apply (still requires approval + credentials)

With `.env.local` pointed at the **same** production project:

```bash
# Prints plan only unless CONFIRM_PRODUCTION_FAMILY_MIGRATION=YES
node scripts/apply-family-household-migration.mjs

CONFIRM_PRODUCTION_FAMILY_MIGRATION=YES node scripts/apply-family-household-migration.mjs
npm run db:verify:family-household
```

## After apply — product checks

1. Elite owner: **Create Family Household**
2. Invite + accept on a second account
3. Share one reminder → Notify Family Members → in-app + email
4. Mark Paid / revoke share / remove member
5. Non-member account must not see household or private reminders
