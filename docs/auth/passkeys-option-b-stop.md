# Option B STOP — Passkey login exception blocked (PR #121)

**Date:** 2026-12-06 (Asia/Seoul)  
**Decision:** **STOP** implementing Face ID → Dashboard without TOTP for MFA-enrolled accounts.  
**Branch:** `cursor/passkey-auth-d5f1`  
**Production:** unchanged. Do not merge solely for this UX. Do not enable `FIRE_PASSKEY_LOGIN_POLICY_ENABLED` in Production.

## Requested experience (Option B)

1. Face ID / Passkey → Dashboard  
2. Email + Password → TOTP if MFA enrolled → Dashboard  
3. Sensitive actions → real AAL2 step-up  

## Mandatory requirement that cannot be met today

> Require verified user verification for eligible passkey sessions. If this cannot be established securely, stop and report the limitation.

### Evidence (Supabase Auth)

| Fact | Source |
| --- | --- |
| Passkey sign-in issues **AAL1**; AMR method `passkey` | Auth behavior / JWT `aal` + `amr` |
| WebAuthn `UserVerification` is **`preferred`**, not `required` | `internal/api/passkey_webauthn.go` |
| UV flag is **not** stored on credentials and **not** in session AMR | [supabase/auth#2907](https://github.com/supabase/auth/issues/2907) |
| JWT claims document `aal` + `amr.method`/`timestamp` only — **no UV field** | [JWT Claims Reference](https://supabase.com/docs/guides/auth/jwt-fields) |
| Client WebAuthn / localStorage / request flags are **untrusted** | Mandatory security req #1 |

Therefore FIRE Nepal **cannot** prove Face ID (or any UV) happened using trusted server-validated session claims. Enabling a passkey login exception without that proof would be an insecure workaround.

## What we did instead (fail-closed)

1. **`src/lib/auth/passkey-login-policy.ts`** — Option B evaluator that:
   - Reads AMR / UV only from trusted claim shapes
   - Rejects password AMR from the passkey exception
   - Rejects client-only signals
   - Requires server flag `FIRE_PASSKEY_LOGIN_POLICY_ENABLED` (default **off**)
   - Still requires verified UV even if the flag is on → **fails closed today**
2. **Login UX unchanged for MFA users** — Face ID → TOTP → Dashboard when MFA enrolled.
3. **AAL2 step-up** for sensitive ops (real Auth TOTP, never forged):
   - Passkey register/delete (existing)
   - Password change (`FireSecurityDashboardPage` + `requireAal2OrChallengeTotp`)
   - Super-admin destructive API (`requireSuperAdminApi` → `requireAal2ForSensitiveApi`)
4. **RLS audit:** no existing `auth.jwt() → aal` policies; workspace RLS is `auth.uid()` ownership. No AAL2 RLS was weakened.
5. **Regression tests:** `scripts/passkey-login-policy.test.mjs` (positive + negative).

## Resume criteria

Re-open Option B login exception only when **all** are true:

1. Auth requires UV for passkey sign-in **or** emits verified UV in JWT/AMR.  
2. App proves exception eligibility from those **server-validated** claims only.  
3. Password AAL1 sessions still cannot obtain the exception (AMR + server checks).  
4. Sensitive ops still require real AAL2.  
5. `FIRE_PASSKEY_LOGIN_POLICY_ENABLED` remains off in Production until explicit approval.

Prefer Auth-native “passkey satisfies AAL2” if Supabase ships it — then retire the app exception.

## Staging iPhone note

Until resume criteria land, staging Face ID verification remains:

**Face ID → authenticator code (if MFA enrolled) → Dashboard.**

Do not treat TOTP-after-Face-ID as a bug; it is the secure Auth-aligned path.
