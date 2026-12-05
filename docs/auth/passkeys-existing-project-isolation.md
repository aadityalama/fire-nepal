# Passkeys on the existing FIRE Nepal Supabase project — isolation audit

**Date:** 2026-12-06 (Asia/Seoul)  
**Decision context:** Free Plan project limit — do **not** create a second Supabase project.  
**Status:** Code-level controls ready; **hosted Auth Passkeys remain OFF** until explicit approval.

## Verdict (STOP before Auth dashboard changes)

**Safe Auth-layer isolation cannot be achieved** on the shared production Supabase project using only application feature flags or email allowlists.

| Control | Isolates UI? | Isolates Auth passkey APIs? |
| --- | --- | --- |
| `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=false` | Yes (default) | Yes — Auth returns `passkey_disabled` while Dashboard Passkeys are off |
| `NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST` | Yes (management UI) | **No** |
| MFA + AAL2 gates in FIRE Nepal UI | Yes | Partially — Auth enforces AAL2 **only if** the user already has verified MFA |
| Separate Supabase project | N/A (unavailable) | Would isolate Auth — **not available** under Free Plan limit |

**Blocker:** Enabling **Authentication → Passkeys** on the existing project turns on WebAuthn registration and sign-in endpoints for the **entire** Auth project. Any client with the anon key and a valid session JWT can call Auth passkey APIs. Accounts **without** MFA can register/delete passkeys at AAL1 via the Auth API (bypassing FIRE Nepal UI). There is no Auth Hook that runs before passkey registration/deletion.

**Therefore:** Do **not** enable hosted Passkeys without explicit owner approval of this residual risk. This agent stops before any project-wide Auth configuration change.

## What enabling Passkeys does *not* do

Enabling Passkeys does **not** by itself:

- Reset passwords or force re-registration
- Migrate or replace existing email/password identities
- Invalidate existing sessions
- Change RLS, memberships, portfolios, or financial rows
- Force existing users to enroll a passkey

Password login, Remember Me, password reset, and TOTP MFA continue to work. Passkey registration attaches credentials to the **existing** user (does not create a duplicate account).

## RP ID / origin constraints (shared project)

| Item | Required value | Why |
| --- | --- | --- |
| RP Display Name | `FIRE Nepal` | Shown in platform prompts |
| RP ID | `firenepal.com` | Stable production RP; changing later invalidates all passkeys |
| Origins (production) | `https://firenepal.com`, `https://www.firenepal.com` | Exact HTTPS origins only |
| Controlled test origin (optional) | `https://passkey-staging.firenepal.com` | Subdomain of RP ID; same passkeys work on production hosts |
| `*.vercel.app` | **Never** | Not a subdomain of `firenepal.com` — browser rejects RP ID |

Passkeys registered against RP ID `firenepal.com` on the controlled test host remain usable on production hosts with the same RP ID. Do **not** set a temporary RP ID such as `passkey-staging.firenepal.com` on the shared project if production will later use `firenepal.com` — that would orphan test credentials and risk a mid-flight RP ID change.

## Controlled testing options (without a second project)

### A. Local only (no hosted Auth change) — preferred until approval

1. Local Supabase: enable `[auth.passkey]` with `rp_id=localhost`, origins `http://localhost:3000`.
2. App: `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=true` and optional allowlist.
3. Prove password + MFA + register/sign-in/remove with a virtual authenticator or platform biometrics on the laptop.
4. **Does not** prove real iPhone Face ID against production Auth.

### B. Shared project + controlled HTTPS host — **requires explicit approval**

Only after you approve the residual non-MFA Auth API risk:

1. DNS + Vercel: attach `passkey-staging.firenepal.com` to a Preview/staging deployment of this branch.
2. Supabase Dashboard → **Authentication → Passkeys** (existing project only):
   - Enable Passkey authentication: `true`
   - RP Display Name: `FIRE Nepal`
   - RP ID: `firenepal.com`
   - Origins: `https://firenepal.com`, `https://www.firenepal.com`, and optionally `https://passkey-staging.firenepal.com`
3. Vercel env for that deployment (not Production):
   - `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=true`
   - `NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST=<dedicated test emails only>`
   - `NEXT_PUBLIC_SITE_URL=https://passkey-staging.firenepal.com`
4. Use **dedicated test accounts** with synthetic finance data only. Never modify real customer accounts for testing.
5. Keep Vercel **Production** flag `false` until a separate go-live approval.

### C. Production go-live — separate approval after B

Clear allowlist (or leave empty), set Production flag `true`, keep RP ID `firenepal.com`, origins production (+ staging host only if still needed).

## Approval request (copy for owner)

Please reply with one of:

1. **Do not enable** hosted Auth Passkeys (continue local-only / code review).
2. **Approve controlled enablement** on the existing project with RP ID `firenepal.com`, origins listed above, app flag + allowlist on staging host only — accepting residual Auth API risk for non-MFA accounts.
3. **Defer** until Auth adds a non-MFA gate / hook for passkey register/delete.

This agent will not flip Dashboard Passkeys or Production env vars without that reply.

## Rollback (if Auth Passkeys were enabled)

1. Set `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=false` (or unset) on all Vercel envs → redeploy.
2. Supabase Dashboard → Authentication → Passkeys → **disable** Enable Passkey authentication → Auth returns `passkey_disabled`.
3. Do **not** change RP ID during rollback.
4. Do **not** delete users, passkeys, MFA factors, or financial records as automatic rollback.
5. Confirm password login still works for a known account.

## Related docs

- [`passkeys.md`](./passkeys.md) — feature overview + production settings
- [`passkeys-staging.md`](./passkeys-staging.md) — controlled HTTPS runbook (shared project)
- [`passkeys-security-hardening.md`](./passkeys-security-hardening.md) — MFA / AAL2 matrix
