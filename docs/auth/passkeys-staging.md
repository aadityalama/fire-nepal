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
| Relying Party Display Name | `FIRE Nepal` |
| Relying Party ID | `firenepal.com` |
| Relying Party Origins | `https://firenepal.com`, `https://www.firenepal.com`, `https://passkey-staging.firenepal.com` |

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
6. Sign out → **Sign in with Passkey / Face ID** → Face ID → workspace opens.
7. If MFA enrolled: password sign-in must show authenticator challenge before dashboard.
8. Cancel Face ID → safe return to login with password still available.
9. Remove passkey (AAL2 if needed) → password login still works.
10. Spot-check: avatar, membership, one finance dashboard — unchanged.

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
