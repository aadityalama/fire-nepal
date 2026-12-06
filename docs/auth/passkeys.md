# FIRE Nepal Passkeys (Face ID / Touch ID / Windows Hello)

Native **Supabase Auth** WebAuthn passkeys (beta). App UI is gated by
`NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` (default **off**).

Optional management allowlist: `NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST` (comma-separated
emails). When set, only listed accounts see register/rename/remove UI. **Allowlists do
not isolate Auth APIs.**

Passkey **registration and removal** require verified **TOTP MFA** and an **AAL2**
session. Once MFA is enrolled, Supabase Auth **server-enforces** AAL2
(`requirePasskeyManagementAAL`). See [`passkeys-security-hardening.md`](./passkeys-security-hardening.md),
shared-project isolation [`passkeys-existing-project-isolation.md`](./passkeys-existing-project-isolation.md),
and the controlled test runbook [`passkeys-staging.md`](./passkeys-staging.md).

## Exact hosted Auth configuration (production)

Do **not** enable until explicitly approved after controlled Face ID testing + security sign-off.
Uses the **existing** FIRE Nepal Supabase project (do not create a second project).

| Setting | Value |
| --- | --- |
| Enable Passkey authentication | `true` (only after approval) |
| Relying Party Display Name | `FIRE Nepal` |
| Relying Party ID | `firenepal.com` |
| Relying Party Origins | `https://firenepal.com`, `https://www.firenepal.com` |

Also set the app flag in the target Vercel environment (controlled host first; Production only after approval):

```bash
NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=true
# Optional during controlled testing:
# NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST=test1@example.com,test2@example.com
```

CLI / `supabase/config.toml` (local Auth only):

```toml
[auth.passkey]
enabled = true

[auth.webauthn]
rp_display_name = "FIRE Nepal"
rp_id = "localhost"
rp_origins = ["http://localhost:3000"]
```

## Security model

1. **Management gate (implemented):** Security Dashboard requires verified authenticator 2FA, then AAL2 (TOTP challenge) before register/remove. Auth rejects AAL1 passkey register/delete once MFA is enrolled.
2. **Allowlist (implemented):** Optional email allowlist hides management for non-test accounts. Does **not** block Auth APIs.
3. **Residual risk:** Auth enforces AAL2 **only when** `HasMFAEnabled()`. If Auth Passkeys are enabled project-wide, accounts **without** MFA can still be targeted via direct Auth API with a stolen AAL1 JWT. Keep Auth Passkeys **off** until that residual is accepted or Auth adds a non-MFA gate.
4. Passkeys are **beta / experimental** (`auth.experimental.passkey: true`). APIs may change.
5. FIRE Nepal never stores biometric images, fingerprints, or device PINs — only Auth public-key metadata.
6. **Vercel Preview** (`*.vercel.app`) cannot share production RP ID `firenepal.com`. Use `passkey-staging.firenepal.com` (or localhost). Do not weaken RP validation or add wildcard origins.

### Hardening phase status

MFA + AAL2 management path is **implemented** in app + Auth (for enrolled MFA users). App allowlist is **implemented** for controlled testing on the shared project. Hosted Auth Passkeys stay **disabled** pending explicit approval (isolation blocker documented). Full residual-risk closure for non-MFA users still needs an Auth-side non-MFA gate.

## Controlled testing strategy (shared project)

1. Local: enable Auth passkeys with `rp_id=localhost`, origins `http://localhost:3000`, set flag + optional allowlist.
2. HTTPS Face ID (after approval): follow [`passkeys-staging.md`](./passkeys-staging.md) — existing project, RP ID `firenepal.com`, host `passkey-staging.firenepal.com`.
3. Password login must remain available as fallback in every environment.

## Rollback

1. Set `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=false` (or unset) and redeploy → UI + client experimental opt-in off.
2. Optionally disable Passkeys in the Supabase Dashboard → Auth returns `passkey_disabled`.
3. Do **not** change RP ID during rollback (preserves future re-enable).
4. Do **not** delete users, passkeys, or financial records as automatic rollback.
5. Password login continues unchanged. TOTP MFA can remain enabled independently.
