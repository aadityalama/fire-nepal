# Passkeys security hardening — investigation (PR #121 follow-up)

**Status: BLOCKED on native Supabase Auth**  
**Date:** 2026-12-05 (Asia/Seoul)  
**Decision:** Do **not** implement TOTP MFA or additional UI gates as a substitute for Auth-server enforcement. Keep production Passkeys **disabled**.

## Requirement

Credential changes (passkey **registration** and **removal**) must be enforced at the **Supabase Auth server**, including for users who do **not** already have MFA enrolled. Application-only password confirmation is insufficient.

## Investigation findings

### 1. Native TOTP MFA + AAL2

Supabase Auth supports TOTP MFA end-to-end:

- `auth.mfa.enroll({ factorType: 'totp' })`
- `auth.mfa.challenge` / `auth.mfa.verify`
- JWT `aal` claim (`aal1` / `aal2`) via `auth.mfa.getAuthenticatorAssuranceLevel()`

Passkey management uses `requirePasskeyManagementAAL` in Auth (`internal/api/passkey_webauthn.go`):

```go
func requirePasskeyManagementAAL(user *models.User, session *models.Session) error {
	if user.HasMFAEnabled() && (session == nil || !session.IsAAL2()) {
		return apierrors.NewForbiddenError(
			apierrors.ErrorCodeInsufficientAAL,
			"AAL2 session is required to manage passkeys when MFA is enabled",
		)
	}
	return nil
}
```

`HasMFAEnabled()` is true only when the user has at least one **verified** MFA factor.

**Implication:** AAL2 is enforced for passkey register/delete **only after** MFA is already enrolled. For the typical FIRE Nepal user (no MFA), Auth accepts any authenticated session (AAL1 JWT).

Auth comments explicitly note that requiring AAL2 for users without MFA “could never be satisfied” (sessions stay AAL1), so Auth intentionally does **not** demand step-up for that population.

### 2. Direct Auth API bypass of app step-up — VERIFIED by design

FIRE Nepal’s password step-up (`sessionStorage` + `signInWithPassword` before UI calls) does **not** bind Auth.

| Actor | Path | Result for user with **no** verified MFA |
| --- | --- | --- |
| Honest user via Security UI | Password prompt → `registerPasskey` / `passkey.delete` | Works (UX friction only) |
| Attacker with stolen access token | `POST /auth/v1/passkeys/registration/options` + verify (or SDK equivalents) | **Succeeds** — bypasses FIRE Nepal UI |
| Attacker after password rotate + session revoke | Sign in with planted passkey | **Still works** — durable account takeover |

Same for delete. Rename (`PATCH`) is not AAL-gated even when MFA is on (cosmetic only).

There is **no** Auth Hook that runs before passkey registration/deletion. Available hooks (Custom Access Token, Before User Created, Password/MFA Verification Attempt) cannot intercept these endpoints.

### 3. Why “require MFA first in the app” is still a UI-only workaround

If FIRE Nepal forced TOTP enrollment in the dashboard before showing Passkeys:

1. Victims without MFA (today: nearly all users) still have Auth endpoints open to any stolen AAL1 JWT.
2. Attacker registers a passkey **before** the victim enrolls MFA — Auth allows it.
3. Only *after* the victim has a verified factor does Auth start rejecting AAL1 management calls.

That does **not** satisfy “including for users without existing MFA enrollment.”

### 4. What would satisfy the requirement (upstream / future)

Any of the following would unblock a secure implementation:

1. **Auth change:** always require recent step-up for passkey register/delete (password reauth, existing passkey ceremony, or AAL2), even when `HasMFAEnabled() == false`.
2. **Auth Hook** before passkey registration/deletion that can reject AAL1 / stale sessions.
3. **Project setting** “passkeys require MFA” that rejects register until a verified factor exists **and** still blocks AAL1 register for non-MFA users (i.e. refuse register until MFA exists — but that alone still needs a server check so stolen JWT cannot register prior to MFA).

None of these are available in hosted Supabase Auth today for FIRE Nepal’s stack.

Custom app WebAuthn + minted sessions is **rejected** (forges/bypasses Auth).

## Proposed architecture (when unblocked)

```
User (any tier) → optional Passkeys
  1. Sign in (password or existing passkey) → AAL1 session cookies (SSR)
  2. Auth-server step-up (native) → register/delete allowed
  3. signInWithPasskey → real Supabase session → middleware/RLS unchanged
  4. Password login + recovery always remain fallback
```

Until then: keep `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` default **off** and do **not** enable hosted Passkeys in production.

## Isolated staging (ready when Auth can enforce)

Do **not** create DNS / projects / production settings without approval. Planned shape:

| Item | Value |
| --- | --- |
| Host | `passkey-staging.firenepal.com` (HTTPS) |
| Supabase | **Separate** project (not production) |
| RP ID | `passkey-staging.firenepal.com` |
| Origins | `https://passkey-staging.firenepal.com` only |
| App flag | `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=true` (staging env only) |
| Production | Passkeys disabled; flag false |

Staging tests (after upstream enforcement exists): stolen-session register/delete must **fail** at Auth; account isolation; register/remove; MFA recovery; password/Remember Me/cookie/avatar/membership regressions.

## Test results (this phase)

| Check | Result |
| --- | --- |
| Auth source `requirePasskeyManagementAAL` | AAL2 **only if** `HasMFAEnabled()` |
| Auth Hooks coverage | **No** passkey pre-hook |
| App step-up bypass | **Possible** via direct Auth API with stolen JWT (non-MFA user) |
| Implementation of MFA UI / extra step-up | **Stopped** — would be UI-only for the required threat model |
| Production Auth / DNS / merge / deploy | **Not modified** |

## References

- supabase/auth `requirePasskeyManagementAAL` (`passkey_webauthn.go`)
- supabase/auth PR [#2565](https://github.com/supabase/auth/pull/2565)
- CVD write-up [ANT-2026-0JJXMV3G](https://red.anthropic.com/2026/cvd/findings/ANT-2026-0JJXMV3G) (registration without step-up for non-MFA)
- FIRE Nepal: `src/lib/auth/passkeys-config.ts`, `PasskeysSecuritySection.tsx`, `docs/auth/passkeys.md`
