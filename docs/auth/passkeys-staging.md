# Passkeys staging runbook — iPhone Face ID (isolated)

**Do not change production Auth, DNS, Vercel Production env, or merge without owner approval.**  
This document lists **manual steps you perform**. The app code already supports MFA + AAL2 gates behind `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED`.

## Goal

Prove Face ID register / sign-in / remove on a real iPhone against an **isolated** Auth project, without enabling Passkeys on production `firenepal.com`.

## Prerequisites (manual)

1. Access to DNS for `firenepal.com` (or ask whoever owns DNS).
2. Access to create a **new** Supabase project (not the production project).
3. Access to Vercel project env vars (Preview / a dedicated staging deployment).
4. iPhone with Face ID + Safari (or Chrome) on the same Apple ID you will test with.
5. Authenticator app (e.g. Google Authenticator / 1Password) for TOTP.

## A. Create isolated Supabase project

1. Supabase Dashboard → **New project** (name e.g. `fire-nepal-passkey-staging`).
2. Note **Project URL** and **anon (publishable)** key.
3. Auth → Providers / Passkeys (beta) → configure:
   - **Enable Passkey authentication:** `true` (**staging project only**)
   - **Relying Party Display Name:** `FIRE Nepal`
   - **Relying Party ID:** `passkey-staging.firenepal.com`
   - **Relying Party Origins:** `https://passkey-staging.firenepal.com` only  
     Do **not** add `*.vercel.app`, production apex, or `www`.
4. Confirm MFA / TOTP is available (default on hosted Auth).
5. Optional: copy only the schema/auth settings you need for login testing — **do not** point staging at production DB.

## B. DNS + TLS for staging host

1. Create DNS record: `passkey-staging.firenepal.com` → your staging host (Vercel CNAME or A as required).
2. Attach the hostname in Vercel (Project → Domains) to the deployment that will run this branch / staging env.
3. Wait for HTTPS to be valid on `https://passkey-staging.firenepal.com`.

## C. Vercel / app environment (staging only)

Set for the **staging** environment (or Preview tied to this domain) — **not** Production:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Staging project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Staging anon key |
| `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` | `true` |
| `NEXT_PUBLIC_SITE_URL` | `https://passkey-staging.firenepal.com` |

Leave Production:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` | unset / `false` |
| Auth Passkeys on **production** Supabase | **disabled** |

Redeploy staging after env changes (build-time `NEXT_PUBLIC_*`).

## D. iPhone Face ID test script

Use Safari on the iPhone (same network / cellular OK). Prefer a **dedicated test account**.

1. Open `https://passkey-staging.firenepal.com/login`.
2. Sign up / sign in with **email + password** (Remember Me on and off once each).
3. Open **Security** → `/dashboard/security`.
4. **Two-factor (2FA):** Enable authenticator → scan QR → confirm 6-digit code → badge shows Session AAL2.
5. **Face ID & Passkeys:** Add passkey → Face ID prompt → success; rename; note `last_used_at` after a sign-in.
6. Sign out → login → **Sign in with Passkey / Face ID** → Face ID → lands in workspace (cookies / middleware OK).
7. If MFA enrolled: password sign-in must show **authenticator challenge** before dashboard.
8. Remove passkey → AAL2 / TOTP if needed → confirm removal.
9. Confirm password login still works after passkey remove.
10. Spot-check: avatar upload, membership page access, one financial dashboard (budget or portfolio) — no regressions.

### Negative checks

- With MFA enrolled, attempt passkey add while session is AAL1 (fresh password login without TOTP) → UI demands code; Auth would reject if called at AAL1.
- Do **not** enable Passkeys on the production Supabase project during this test.

## E. After testing (manual)

1. Keep Production flag **false** and production Auth Passkeys **off**.
2. Optionally disable Passkeys on the staging Supabase project when done.
3. Do **not** merge/enable production until you explicitly approve.

## Rollback (staging)

1. Set staging `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=false` and redeploy.
2. Disable Passkeys in the staging Supabase Auth dashboard.
3. Leave RP ID unchanged if you may re-test later.
