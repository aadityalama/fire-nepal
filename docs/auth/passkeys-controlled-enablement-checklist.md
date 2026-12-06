# Controlled Face ID enablement checklist (existing FIRE Nepal Supabase)

**Owner-executed steps only.** This agent does **not** flip Auth or Production env.  
**Do not merge PR #121** until you explicitly approve.  
**Do not treat `NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST` as API-level protection** — it only hides management UI.

## Why Preview shows “FLAG OFF”

`NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` is a **build-time** Next.js public env var.  
Current Preview builds leave it unset/`false`, so Security shows Face ID & Passkeys as **Flag off**.  
TOTP QR can still appear because MFA is independent of the passkey flag.

Turning the flag on for `*.vercel.app` alone is **not enough** for Face ID: WebAuthn RP ID `firenepal.com` is invalid on Vercel’s `*.vercel.app` host. You need a `firenepal.com` subdomain (below).

---

## Phase 0 — Password + TOTP regression (do this first)

Use a **dedicated test account** (not a real customer). On your working Preview/workspace:

| # | Check | Expected |
| --- | --- | --- |
| 0.1 | Sign out → sign in with email + password | Lands in workspace (no “Could not open your workspace…”) |
| 0.2 | Remember Me on → close Safari → reopen → still signed in (or session cookie behavior as designed) | Password path intact |
| 0.3 | Remember Me off → session behaves as session cookie | Password path intact |
| 0.4 | `/dashboard/security` → **Two-factor (2FA)** → Enable → QR + secret appear | You already confirmed QR |
| 0.5 | Enter 6-digit code → authenticator verified | Badge / AAL2 ready |
| 0.6 | Sign out → password sign-in → MFA challenge → enter code → workspace | Login MFA path works |
| 0.7 | Spot-check membership + one finance screen | Unchanged data |

Only after 0.1–0.7 pass, continue.

---

## Phase 1 — Controlled HTTPS host (no Auth toggle yet)

### 1A. DNS

1. DNS provider for `firenepal.com` → create record:
   - **Host:** `passkey-staging`
   - **Type:** CNAME (typical for Vercel) → value Vercel shows when you add the domain  
     (or follow Vercel’s exact DNS instructions when attaching the domain)
2. Do **not** point this at production Apex accidentally.

### 1B. Vercel domain

1. Vercel → project **fire-nepal** → **Settings → Domains**
2. Add `passkey-staging.firenepal.com`
3. Assign it to the Preview / branch deployment for `cursor/passkey-auth-d5f1` (or the environment that serves PR #121)
4. Wait until HTTPS is valid: open `https://passkey-staging.firenepal.com/login`

### 1C. Vercel environment variables (Preview / staging only — **not Production**)

Vercel → **fire-nepal** → **Settings → Environment Variables**

Set for **Preview** (and/or a dedicated staging env tied to that domain). Leave **Production** unchanged:

| Variable | Value | Environments |
| --- | --- | --- |
| `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` | `true` | Preview only |
| `NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST` | Your **test** emails only, comma-separated (e.g. `passkey-test@…`) | Preview only |
| `NEXT_PUBLIC_SITE_URL` | `https://passkey-staging.firenepal.com` | Preview only |
| `NEXT_PUBLIC_SUPABASE_URL` | Existing FIRE Nepal project URL (**unchanged**) | Already set |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Existing anon key (**unchanged**) | Already set |

**Production must stay:**

| Variable | Production value |
| --- | --- |
| `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` | unset / `false` |
| `NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST` | unset (or leave restricted) |

Redeploy Preview after changing `NEXT_PUBLIC_*` (required for rebuild).  
Confirm on `https://passkey-staging.firenepal.com/dashboard/security` that Flag off is gone for allowlisted accounts.  
Face ID register will still fail until Phase 2 Auth Passkeys are enabled.

---

## Phase 2 — Supabase Auth Passkeys (existing project) — **explicit approval required**

Do this **only** after you reply with approval to enable Passkeys on the shared project.

### Dashboard path

1. Open the **existing** FIRE Nepal Supabase project (not a new project)
2. **Authentication** → **Passkeys** (beta)
3. Set:

| Setting | Exact value |
| --- | --- |
| Enable Passkey authentication | `true` |
| Relying Party Display Name | `FIRE Nepal` |
| Relying Party ID | `firenepal.com` |
| Relying Party Origins | `https://firenepal.com,https://www.firenepal.com,https://passkey-staging.firenepal.com` |

### Rules

- RP ID must stay `firenepal.com` (stable; changing later invalidates all passkeys)
- Origins must be exact HTTPS URLs (no wildcards)
- **Never** add `https://*.vercel.app` or any `*.vercel.app` host
- Do **not** create a second Supabase project

### What this does / does not do

| Effect | Yes/No |
| --- | --- |
| Opens Auth passkey register/sign-in APIs **project-wide** | Yes |
| Resets passwords / user IDs / sessions | No |
| Migrates identities or creates duplicate users on register | No (binds to existing signed-in user) |
| Changes RLS, memberships, financial rows | No |
| Forces existing users to enroll Face ID | No |
| Makes UI allowlist protect Auth APIs | **No** |

### Residual security risk (must accept)

Once enabled, any client with the anon key + a valid **AAL1** JWT for an account **without** MFA can call Auth passkey register/delete directly (bypass FIRE Nepal UI).  
FIRE Nepal UI still requires TOTP + AAL2; Auth enforces AAL2 only after MFA is enrolled.  
Allowlist = UI only.

---

## Phase 3 — iPhone Face ID script (test account only)

On **Safari** at `https://passkey-staging.firenepal.com` (not `*.vercel.app`):

1. Password login (Remember Me once each way)
2. Security → ensure TOTP verified + AAL2
3. Face ID & Passkeys → Add → Face ID → success; rename
4. Sign out → Sign in with Passkey / Face ID → workspace
5. Cancel Face ID → back to login; password still works
6. Failed/unavailable Face ID → password fallback
7. Remove passkey → password login still works
8. Non-allowlisted account (if allowlist set) → management UI “Not available”; password unchanged

---

## Rollback

1. Vercel Preview: set `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=false` (or remove) → redeploy  
2. Vercel Production: confirm flag still false  
3. Supabase → Authentication → Passkeys → **disable** Enable Passkey authentication  
4. Leave RP ID `firenepal.com` unchanged  
5. Do **not** delete users, passkeys, MFA factors, memberships, or financial records as automatic rollback  
6. Confirm password login (+ TOTP if enrolled) on a known test account  

---

## Approval phrase (reply in chat to proceed with Phase 2)

> **I approve enabling Passkeys on the existing FIRE Nepal Supabase project** with RP ID `firenepal.com` and origins `https://firenepal.com`, `https://www.firenepal.com`, `https://passkey-staging.firenepal.com`. I accept the residual non-MFA Auth API risk. Do not merge PR #121. Do not change Production app flag yet.

Until that exact approval, keep Auth Passkeys **disabled**.
