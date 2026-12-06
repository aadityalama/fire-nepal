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
| Emails | App fail-closed on Passkey staging Preview (blocks Resend even if key inherited). Still **unset** Preview `RESEND_API_KEY` / `ADMIN_NOTIFICATION_EMAIL` when possible. Supabase Auth emails stay on staging SMTP. |
| Cron | App returns **403** on Passkey staging for all `/api/cron/*` (incl. manual). Production cron unchanged. |
| Payments | No production payment webhooks pointed at Preview; membership proofs stay on staging storage |
| Data | Do **not** dump/restore production DB into staging |

## Exact env file (MacBook — do not commit)

Use a **separate** gitignored file. Do **not** overwrite `.env.local`.

Full MacBook steps: [`passkeys-staging-macbook-setup.md`](./passkeys-staging-macbook-setup.md)

```bash
cp .env.staging.local.example .env.staging.local
chmod 600 .env.staging.local
```

Fill staging-only values in `.env.staging.local`. Production blocklist default:

```bash
FIRE_NEPAL_PRODUCTION_SUPABASE_REF=mnxxcewvgnohsavojdzu
```

Get DB URL: Staging Supabase → **Project Settings → Database → Connection string (URI)**. Percent-encode special characters in the password.

## Exact commands (verify first — no apply yet)

From repo root on `cursor/passkey-auth-d5f1`:

```bash
npm run audit:staging-migrations
npm run verify:staging-schema
npm run dry-run:staging-schema
```

Expected: audit passed; Auth health OK; dry-run via `supabase@3.5.0 --remote=<url>` lists migrations; **nothing applied**.  
CLI notes: v3 rejects `[inbucket]` (use `[local_smtp]`); prefer `--remote=` over deprecated `--db-url`.

## Exact command to apply schema (only after verify + dry-run pass + your approval)

```bash
FIRE_NEPAL_DB_TARGET=staging CONFIRM_STAGING_SCHEMA_PUSH=I_UNDERSTAND_STAGING_ONLY npm run db:push:staging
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
| No staging credentials in the agent VM | Create `.env.staging.local` on your MacBook (see macbook setup doc). Do not paste secrets in chat. |
| Production blocklist | Default `mnxxcewvgnohsavojdzu` is baked into staging guards |
| Confirm Preview isolation | Confirm branch Preview env points at **staging** only; Production unchanged |
| Explicit apply approval | Reply that staging schema push is approved after audit + verify + dry-run pass |

## Rollback (staging schema only)

- Staging only: you may reset the staging database from Supabase Dashboard (**Settings → General → Reset database**) if needed — **never** reset production.  
- Or disable Preview passkey flag / point Preview back away from staging.  
- Do not delete production users, passkeys, MFA, memberships, or financial rows.
