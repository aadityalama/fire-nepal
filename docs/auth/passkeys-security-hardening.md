# Passkeys security hardening — MFA + AAL2 (PR #121)

**Status: App MFA + Auth AAL2 + allowlist implemented; hosted Auth Passkeys still OFF**  
**Date:** 2026-12-06 (Asia/Seoul)  
**Decision:** Ship Supabase TOTP MFA + AAL2 gates for passkey register/remove, plus an optional test-account allowlist. Use the **existing** FIRE Nepal Supabase project (no second project). Keep hosted Passkeys **disabled** until isolation residual risk is explicitly approved. See [`passkeys-existing-project-isolation.md`](./passkeys-existing-project-isolation.md).

## Requirement

Credential changes (passkey **registration** and **removal**) must be enforced at the **Supabase Auth server** for users who manage passkeys via FIRE Nepal. FIRE Nepal additionally requires verified TOTP before exposing management actions.

## What Auth enforces today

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

| User state | Session | Auth register/delete |
| --- | --- | --- |
| No verified MFA | AAL1 | **Allowed** (Auth) |
| Verified MFA | AAL1 | **Rejected** (`insufficient_aal`) |
| Verified MFA | AAL2 | **Allowed** |

## What FIRE Nepal implements

1. **TOTP MFA** on Security Dashboard (`TotpMfaSecuritySection`) — enroll / verify / unenroll.
2. **Login MFA challenge** when `currentLevel=aal1` and `nextLevel=aal2`.
3. **Passkey management** requires verified TOTP + AAL2 (`PasskeysSecuritySection`); AAL1 triggers `TotpChallengeForm` before register/remove.
4. Auth then **server-enforces** AAL2 for those users.

Helpers: `src/lib/auth/mfa.ts`.

## Residual risk (honest)

If Auth Passkeys are enabled **project-wide**, accounts **without** MFA can still call Auth passkey APIs with a stolen AAL1 JWT (bypassing FIRE Nepal UI). There is **no** Auth Hook before passkey registration/deletion.

Mitigation until Auth adds a non-MFA gate:

- Keep **Auth Passkeys disabled** on the existing FIRE Nepal Supabase project until approval.
- App allowlist (`NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST`) restricts **UI only** — not Auth APIs.
- Require MFA before UI management (already implemented).
- Controlled HTTPS testing (after approval) uses RP ID `firenepal.com` + `passkey-staging.firenepal.com` origin on the **same** project.

## Upstream options for full closure

1. Auth always requires recent step-up for passkey register/delete (even without MFA).
2. Auth Hook before passkey registration/deletion.
3. Project setting “passkeys require MFA” that rejects register until a verified factor exists **and** blocks AAL1 for non-MFA users.

## Architecture (current)

```
User → password or passkey sign-in → AAL1 (or MFA challenge → AAL2)
Security → enable TOTP → verify → AAL2
Passkeys UI → require MFA + AAL2 → Auth register/delete (server AAL2 if MFA)
Password login + Remember Me + recovery always remain
```

`NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` default **off**. Do **not** enable hosted Passkeys without approval.

## Controlled testing (shared project)

See [`passkeys-staging.md`](./passkeys-staging.md) and [`passkeys-existing-project-isolation.md`](./passkeys-existing-project-isolation.md). Do **not** create a second Supabase project. Do **not** change DNS / Auth / Production env without owner approval.

| Item | Value |
| --- | --- |
| Host | `passkey-staging.firenepal.com` (HTTPS) |
| Supabase | **Existing** FIRE Nepal project |
| RP ID | `firenepal.com` (same as production — do not use a temporary RP ID) |
| Origins | production hosts + `https://passkey-staging.firenepal.com` (never `*.vercel.app`) |
| App flag | `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=true` (staging deployment only) |
| Allowlist | `NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST` = dedicated test emails |
| Production | Auth Passkeys disabled until approval; flag false |

## Test results (this phase)

| Check | Result |
| --- | --- |
| Auth `requirePasskeyManagementAAL` | AAL2 **only if** `HasMFAEnabled()` |
| App TOTP MFA + login challenge | **Implemented** |
| App passkey gate on MFA + AAL2 | **Implemented** |
| App test-account allowlist | **Implemented** (UI only) |
| Shared-project isolation | **Cannot fully isolate Auth APIs** — documented STOP |
| Residual non-MFA Auth API risk | **Documented** — keep Auth Passkeys off until approval |
| Production Auth / DNS / merge / deploy | **Not modified** without approval |

## References

- supabase/auth `requirePasskeyManagementAAL` (`passkey_webauthn.go`)
- supabase/auth PR [#2565](https://github.com/supabase/auth/pull/2565)
- CVD write-up [ANT-2026-0JJXMV3G](https://red.anthropic.com/2026/cvd/findings/ANT-2026-0JJXMV3G)
- FIRE Nepal: `src/lib/auth/mfa.ts`, `PasskeysSecuritySection.tsx`, `docs/auth/passkeys.md`
