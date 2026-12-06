# MacBook setup: staging credentials (gitignored file)

**Goal:** Configure staging Supabase credentials for verify + dry-run without touching production `.env.local` or printing secrets.

## Rules

- Use **`.env.staging.local` only** (gitignored via `.env*` / `.env*.local`).
- Do **not** overwrite or rename `.env.local`.
- Do **not** paste secrets into Slack/chat/PR comments.
- Do **not** commit `.env.staging.local`.
- Production project ref blocklist: `mnxxcewvgnohsavojdzu`.

## Step-by-step (Terminal on your MacBook)

### 1. Open the repo on the PR branch

```bash
cd /path/to/fire-nepal
git fetch origin cursor/passkey-auth-d5f1
git checkout cursor/passkey-auth-d5f1
git pull origin cursor/passkey-auth-d5f1
```

### 2. Create the staging env file from the example

```bash
cp .env.staging.local.example .env.staging.local
chmod 600 .env.staging.local
```

Confirm git ignores it:

```bash
git check-ignore -v .env.staging.local
```

### 3. Fill staging values (from Supabase staging project only)

Open `.env.staging.local` in a local editor (not shared):

1. Staging Dashboard → **Project Settings → General** → copy **Reference ID** → `STAGING_SUPABASE_PROJECT_REF`
2. **Project Settings → API** → Project URL → `STAGING_SUPABASE_URL`
3. Same page → `anon` / publishable key → `STAGING_SUPABASE_ANON_KEY`
4. Same page → `service_role` secret → `STAGING_SUPABASE_SERVICE_ROLE_KEY`
5. **Project Settings → Database** → Connection string **URI** → `STAGING_SUPABASE_DB_URL`  
   Percent-encode special characters in the DB password.
6. Leave `FIRE_NEPAL_PRODUCTION_SUPABASE_REF=mnxxcewvgnohsavojdzu`
7. Keep `FAIL_IF_*=1` lines so verify fails if Resend/admin/cron secrets leak into this file
8. Do **not** set `CONFIRM_STAGING_SCHEMA_PUSH` until you explicitly approve apply

### 4. Confirm Vercel Preview isolation (dashboard checklist)

For Preview branch `cursor/passkey-auth-d5f1` only:

| Variable | Must be |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Staging URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Staging anon |
| `SUPABASE_SERVICE_ROLE_KEY` | Staging service role (Secret) |
| `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` | `true` (Preview only) |
| Production env of the same keys | Unchanged / production project |

Also for Preview (recommended):

| Variable | Staging Preview posture |
| --- | --- |
| `RESEND_API_KEY` | unset |
| `ADMIN_NOTIFICATION_EMAIL` | unset |
| `CRON_SECRET` | unset or staging-only value ≠ Production |
| Payment webhooks | not pointed at Preview |

Vercel Cron Jobs run on **Production** deployments only; still keep Preview cron secret isolated.

### 5. Run local verification (no apply)

```bash
npm run audit:staging-migrations
npm run verify:staging-schema
npm run dry-run:staging-schema
```

Expected:

- Audit: **AUDIT PASSED**
- Verify: Auth health OK; tables missing or present reported; secrets not printed
- Dry-run: uses pinned `supabase@3.5.0` with `--remote=<postgres-url>` (not deprecated `--db-url`); lists migrations; **does not apply**
- `supabase/config.toml` must contain `[local_smtp]` (not `[inbucket]`) — already fixed on this branch

If dry-run previously failed with `DbConfigLoadError` / `inbucket` or `--db-url is deprecated`, pull the latest `cursor/passkey-auth-d5f1` and retry.

### 6. Stop

Do not run `npm run db:push:staging` until:

1. All three commands above pass  
2. You explicitly approve apply in chat  

## If something fails

- `Missing .env.staging.local` → repeat step 2–3  
- Staging ref equals `mnxxcewvgnohsavojdzu` → you pointed at production; fix immediately  
- Auth health fail → wrong staging URL/anon key pair  
- Dry-run fail → fix DB URI / network / password encoding; still no apply performed  
