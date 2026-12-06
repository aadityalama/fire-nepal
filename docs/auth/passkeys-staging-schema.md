# Staging Supabase schema setup (Face ID / PR #121)

**Scope:** separate FIRE Nepal **staging** Supabase project only.  
**Do not** run against production. **Do not** copy production customer data. **Do not** merge PR #121 from this step.

Passkeys + TOTP live in **Auth** (already enabled on staging). Empty `public` does **not** block Auth login / MFA / passkeys, but hub profile, membership entitlement, and finance soft-fail without schema. This runbook applies **schema only** (all repo migrations) to staging.

## What you already did

- Separate staging Supabase project created  
- Passkeys + TOTP MFA enabled on staging Auth  
- Five branch-specific Vercel Preview env vars configured  

## What is still missing

Staging `public` has **no tables/views** → apply repo migrations to staging DB.

## Isolation rules (verify before push)

| Concern | Required staging posture |
| --- | --- |
| API URL / keys | Preview `NEXT_PUBLIC_SUPABASE_*` + server `SUPABASE_SERVICE_ROLE_KEY` must be **staging project only** |
| DB URL | Staging Database connection string only |
| Emails | Preview: **unset** `RESEND_API_KEY` and `ADMIN_NOTIFICATION_EMAIL` (or use a staging sink inbox) |
| Cron | Vercel Cron runs on **Production** only; Preview must **not** reuse Production `CRON_SECRET` if you manually hit cron routes |
| Payments | No production payment webhooks pointed at Preview; membership proofs stay on staging storage |
| Data | Do **not** dump/restore production DB into staging |

## Exact env file (create locally — do not commit)

Create `.env.local` (or export in shell) with **staging values only**:

```bash
FIRE_NEPAL_DB_TARGET=staging
STAGING_SUPABASE_PROJECT_REF=YOUR_STAGING_PROJECT_REF
STAGING_SUPABASE_URL=https://YOUR_STAGING_PROJECT_REF.supabase.co
STAGING_SUPABASE_ANON_KEY=YOUR_STAGING_ANON_OR_PUBLISHABLE_KEY
STAGING_SUPABASE_SERVICE_ROLE_KEY=YOUR_STAGING_SERVICE_ROLE_KEY
STAGING_SUPABASE_DB_URL=postgresql://postgres.YOUR_STAGING_PROJECT_REF:URL_ENCODED_PASSWORD@aws-0-REGION.pooler.supabase.com:6543/postgres
FIRE_NEPAL_PRODUCTION_SUPABASE_REF=YOUR_PRODUCTION_PROJECT_REF
```

Optional hard fails for side effects in the same shell/file:

```bash
FAIL_IF_RESEND_CONFIGURED=1
FAIL_IF_ADMIN_NOTIFICATION_EMAIL=1
FAIL_IF_CRON_SECRET_CONFIGURED=1
```

Get DB URL: Staging Supabase → **Project Settings → Database → Connection string (URI)**. Percent-encode special characters in the password.

## Exact commands (verify first — no apply yet)

From repo root on `cursor/passkey-auth-d5f1`:

```bash
node scripts/verify-staging-schema-ready.mjs
```

Expected: Auth health OK; probe tables mostly **Missing**; prints `READY` and does **not** push.

## Exact command to apply schema (only after verify passes + your approval)

```bash
FIRE_NEPAL_DB_TARGET=staging CONFIRM_STAGING_SCHEMA_PUSH=I_UNDERSTAND_STAGING_ONLY node scripts/push-staging-schema.mjs
```

This runs `supabase db push --db-url <staging>` for all `supabase/migrations/*.sql` (~86 files).  
`supabase/seed.sql` is an empty placeholder (no production rows).

## Post-apply verification

```bash
node scripts/verify-staging-schema-ready.mjs
```

Expect `user_profiles` (and related probes) **Present**. Then on the Preview host wired to staging:

1. Sign up / sign in with a **new staging-only** test user  
2. Confirm `/hub` opens without workspace stall logout  
3. Security → TOTP enroll/verify  
4. Face ID register / sign-in / remove (with Auth Passkeys already on staging)

## What this agent cannot do without you

| Blocker | Action required from you |
| --- | --- |
| No staging credentials in the agent VM | Paste staging URL / anon / service role / DB URI into a local `.env.local` **or** approve binding staging secrets for this agent — **do not paste production secrets** |
| Production project ref unknown here | Set `FIRE_NEPAL_PRODUCTION_SUPABASE_REF` so push scripts can refuse production |
| Confirm Preview isolation | Confirm the five Preview env vars point at **staging** Supabase only; Production env unchanged |
| Explicit apply approval | Reply that staging schema push is approved after verify passes |

## Rollback (staging schema only)

- Staging only: you may reset the staging database from Supabase Dashboard (**Settings → General → Reset database**) if needed — **never** reset production.  
- Or disable Preview passkey flag / point Preview back away from staging.  
- Do not delete production users, passkeys, MFA, memberships, or financial rows.
