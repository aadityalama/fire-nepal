# FIRE Nepal Passkeys (Face ID / Touch ID / Windows Hello)

Native **Supabase Auth** WebAuthn passkeys (beta). App UI is gated by
`NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED` (default **off**).

## Exact hosted Auth configuration (production)

Do **not** enable until explicitly approved.

| Setting | Value |
| --- | --- |
| Enable Passkey authentication | `true` (only after approval) |
| Relying Party Display Name | `FIRE Nepal` |
| Relying Party ID | `firenepal.com` |
| Relying Party Origins | `https://firenepal.com`, `https://www.firenepal.com` |

Also set the app flag in the target Vercel environment:

```bash
NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=true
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

## Security limitations (must stay honest in product copy)

1. **Recent authentication is not fully server-enforced.** Supabase Auth requires AAL2 for passkey register/delete **only when MFA is enrolled**. FIRE Nepal’s password confirmation before add/remove is an **application-layer** control. A stolen access token can still call Auth passkey APIs directly.
2. Passkeys are **beta / experimental** (`auth.experimental.passkey: true`). APIs may change.
3. FIRE Nepal never stores biometric images, fingerprints, or device PINs — only Auth public-key metadata.
4. **Vercel Preview** (`*.vercel.app`) cannot share production RP ID `firenepal.com`. Do not weaken RP validation or add wildcard production origins.

### Hardening phase status (blocked)

See [`passkeys-security-hardening.md`](./passkeys-security-hardening.md). Native Auth **cannot** enforce step-up for users **without** existing MFA. Shipping TOTP UI as a prerequisite would still leave stolen AAL1 JWTs able to call Auth register/delete before MFA exists. **Do not enable production Passkeys** until Auth provides server enforcement for that case.

## Isolated testing strategy

1. Local: enable Auth passkeys with `rp_id=localhost`, origins `http://localhost:3000`, set `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=true`.
2. Optional staging: host under a subdomain of `firenepal.com` (e.g. `staging.firenepal.com`) and list that exact origin — never `*.vercel.app` in production origins.
3. Password login must remain available as fallback in every environment.

## Rollback

1. Set `NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=false` (or unset) and redeploy → UI + client experimental opt-in off.
2. Optionally disable Passkeys in the Supabase Dashboard → Auth returns `passkey_disabled`.
3. Do **not** change RP ID during rollback (preserves future re-enable).
4. Password login continues unchanged.
