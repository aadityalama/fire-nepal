# Follow-up: `@supabase/ssr` `tokens-only` cookie encode

Status: **documented, not enabled** on `fix/auth-session-recovery`.

## Evidence from installed `@supabase/ssr@0.10.3`

- API: `createBrowserClient` / `createServerClient` accept `cookies: { encode: "tokens-only" | "user-and-tokens" }`.
- Default remains `user-and-tokens` (full `user` object including `user_metadata` in cookies).
- Marked `@experimental` in package types.
- Browser + server + middleware + `/auth/callback` must use the **same** encode mode.
- With `tokens-only`, `getSession().user` is unavailable server-side; use `getUser()` / `getClaims()` (middleware already uses `getUser()`).

## Why not in this PR

1. Measured: if the **access token JWT** still embeds a large `user_metadata.avatar_url`, tokens-only cookies remain enormous (~540 chunks).
2. Permanent prevention is removing Base64 from metadata + Storage URLs (implemented in this PR).
3. Enabling encode requires a coordinated session migration and broader regression coverage.

## Enablement checklist (future PR)

- [ ] Confirm production `raw_user_meta_data` is small for all active users.
- [ ] Set `encode: "tokens-only"` on browser, server, middleware, and callback clients.
- [ ] Audit any `getSession().user` server usage (currently client-only in ProductAuthContext).
- [ ] Preview: login, logout, refresh, Remember Me, Hub, Smart Reminders, entitlement API.
