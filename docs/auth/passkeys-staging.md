# Passkeys controlled testing runbook — existing FIRE Nepal Supabase project

**Do not change production Auth, DNS, Vercel Production env, or merge without owner approval.**  
If a **separate staging Supabase project** is available, prefer it for Passkeys/TOTP/schema (keeps production Auth Passkeys off). Apply schema via [`passkeys-staging-schema.md`](./passkeys-staging-schema.md) — never copy production data.

Read the isolation audit first: [`passkeys-existing-project-isolation.md`](./passkeys-existing-project-isolation.md).  
**Owner click-path checklist:** [`passkeys-controlled-enablement-checklist.md`](./passkeys-controlled-enablement-checklist.md).  
**Staging schema (empty public → migrations):** [`passkeys-staging-schema.md`](./passkeys-staging-schema.md).  
**MacBook staging env file setup:** [`passkeys-staging-macbook-setup.md`](./passkeys-staging-macbook-setup.md).

## Goal

Prove Face ID register / sign-in / remove on a real iPhone against the **existing** Auth project, with:

- App feature flag off in Production
- Optional email allowlist for management UI
- Dedicated test accounts only
- Honest acceptance that enabling Auth Passkeys is **project-wide**

## Prerequisites (manual)

1. Access to DNS for `firenepal.com`.
2. Access to the **existing** FIRE Nepal Supabase project (not a new one).
3. Access to Vercel env vars (Preview / dedicated staging deployment — not Production).
4. iPhone with Face ID + Safari (or Chrome).
5. Authenticator app for TOTP.
6. Explicit approval to enable Auth Passkeys on the shared project (see isolation doc).

## A. Controlled HTTPS host (same RP ID as production)

1. Create DNS: `passkey-staging.firenepal.com` → Vercel (CNAME/A as required).
2. Attach the hostname in Vercel to the deployment that runs this branch.
3. Wait for valid HTTPS on `https://passkey-staging.firenepal.com`.
4. Do **not** use `*.vercel.app` as an RP origin (RP ID mismatch with `firenepal.com`).

## B. Supabase Auth (existing project only) — **approval required**

Dashboard path: **Authentication → Passkeys**

| Setting | Value |
| --- | --- |
| Enable Passkey authentication | `true` (**only after approval**) |
| Relying Party Display Name | Shared project: `FIRE Nepal`. **Dedicated staging project:** `FIRE Nepal Staging` |
| Relying Party ID | Shared project: `firenepal.com` (OS picker shows this). **Dedicated staging project:** `passkey-staging.firenepal.com` so the native picker is staging-specific |
| Relying Party Origins | Shared: `https://firenepal.com`, `https://www.firenepal.com`, `https://passkey-staging.firenepal.com`. Dedicated staging: `https://passkey-staging.firenepal.com` only |

### Potential impact

- Auth passkey register/sign-in endpoints become available project-wide.
- Password / session / MFA / RLS / financial data are **not** reset by this toggle.
- Residual: non-MFA accounts can be targeted via Auth API with a stolen AAL1 JWT.
- App UI can still stay hidden via flag + allowlist on Production.

### Rollback

1. Disable Enable Passkey authentication → `passkey_disabled`.
2. Keep RP ID unchanged.
3. Set app flag false and redeploy.
4. Confirm password login; do not mass-delete users or passkeys.

## C. Vercel / app environment (staging deployment only)

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Existing FIRE Nepal project URL (unchanged) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Existing anon key (unchanged) |
| `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` | `true` |
| `NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST` | Comma-separated **test** emails only |
| `NEXT_PUBLIC_SITE_URL` | `https://passkey-staging.firenepal.com` |

Leave **Production**:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` | unset / `false` |
| `NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST` | unset (or leave restricted until go-live) |

Redeploy after env changes (`NEXT_PUBLIC_*` is build-time).

## D. iPhone Face ID test script (test accounts only)

1. Open `https://passkey-staging.firenepal.com/login`.
2. Sign in with email + password (Remember Me on and off once each).
3. Open **Security** → `/dashboard/security`.
4. **Two-factor (2FA):** Enable authenticator → QR → 6-digit code → AAL2.
5. **Face ID & Passkeys:** Add passkey → Face ID → success; rename; note `last_used_at` after sign-in.
6. Sign out → **Sign in with Passkey / Face ID** → Face ID (native / platform preferred; QR & security key remain OS fallbacks).
7. **AAL reality check:** `signInWithPasskey()` is **AAL1**. If TOTP MFA is enrolled (required before adding passkeys), Auth still requires the **6-digit authenticator** after Face ID before the session is AAL2 — do **not** skip it. Accounts without MFA can open the workspace after Face ID alone. Password sign-in with MFA enrolled must also show the authenticator challenge.
8. Dedicated staging Auth: confirm the OS picker shows `passkey-staging.firenepal.com` (not production `firenepal.com`). If it shows `firenepal.com`, set staging Dashboard → Authentication → Passkeys RP ID to `passkey-staging.firenepal.com`, then re-register the test passkey.
9. Cancel Face ID → safe return to login with password still available.
10. Remove passkey (AAL2 if needed) → password login still works.
11. Spot-check: avatar, membership, one finance dashboard — unchanged.

### Why Face ID alone may not open the dashboard

Supabase Auth currently treats passkey sign-in as **AAL1** (same class as password). There is no supported project setting for “passkey satisfies AAL2”. FIRE Nepal therefore:

- Opens the workspace after Face ID when Auth reports MFA is not required (`nextLevel` is not `aal2`).
- Keeps the authenticator challenge when MFA is enrolled (`currentLevel: aal1`, `nextLevel: aal2`).
- Never forges AAL2 or disables TOTP for MFA-enabled accounts.
- Still requires verified TOTP + AAL2 to add/remove passkeys (Auth-enforced).

**Option B STOP:** Face ID → Dashboard without TOTP (for MFA-enrolled accounts) is **blocked** until Auth exposes verified user verification in trusted session claims. See [`passkeys-option-b-stop.md`](./passkeys-option-b-stop.md). Do not enable `FIRE_PASSKEY_LOGIN_POLICY_ENABLED` in Production.

**Future:** if Supabase ships “passkey satisfies AAL2” (or verified UV in AMR/JWT), re-evaluate the gate in `passkey-session-assurance.ts` / `passkey-login-policy.ts`. Until then, the secure architecture is Face ID (first factor) + TOTP (second factor when enrolled).

### Negative checks

- Non-allowlisted account (if allowlist set): management UI shows “Not available”; password login unaffected.
- Unauthorized routes with flag off on Production: no experimental passkey CTA.
- Never enable Passkeys without approval; never modify real customer accounts for testing.

## E. After testing

1. Keep Production flag **false** until separate go-live approval.
2. Optionally disable Auth Passkeys again if you are not ready for residual risk.
3. Do **not** merge/enable Production without explicit approval.

## Local alternative (no hosted Auth change)

```toml
[auth.passkey]
enabled = true

[auth.webauthn]
rp_display_name = "FIRE Nepal"
rp_id = "localhost"
rp_origins = ["http://localhost:3000"]
```

```bash
NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=true
NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST=you@example.com
```
