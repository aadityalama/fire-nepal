# Login & authentication performance (FIRE Nepal)

## Confirmed root causes (measured against production `https://www.firenepal.com`)

### 1. Unauthorized on the sign-in page

Unauthenticated probes (2026-12-04, Seoul time):

| Endpoint | Status | Body (no secrets) |
| --- | --- | --- |
| `GET /api/membership/entitlement` | **401** | `{"error":"Unauthorized"}` |
| `GET /api/scheduled-reminders` | **401** | `{"ok":false,"error":"Unauthorized"}` |
| `GET /api/cashflow` | **401** | `{"ok":false,"error":"Unauthorized"}` |
| `GET /api/auth/session` | 401 | `{"user":null}` |
| `GET /api/auth/admin-status` | 200 | admin flags false |

**Mechanism on production `main` (before this PR):** the browser Supabase client persisted sessions in **localStorage**, while server routes / middleware read **cookies**. `getSession()` could report a user while `credentials: "include"` API calls had no valid cookie → global providers (`FireMembershipProvider`, `SmartRemindersProvider`, finance hydrate) fired protected APIs on `/login` and surfaced **Unauthorized** (reminders via Sonner toast).

PR #114 already switches the browser client to **cookie storage** with oversized-cookie refusal. This performance PR builds on that and adds `authReady` gating so protected fetches never run during auth bootstrap or on auth surfaces without a ready session.

### 2. Slow login UX

Additional bottlenecks identified in code:

- Login UI blocked on a full-page “Checking your session…” spinner until `getSession()` finished.
- After `signInWithPassword`, optional `getSession()` + `refreshSession()` ran even when a session was already returned.
- Duplicate redirect owners (submit handler + effect) and prefetch races (removed in #114; kept single-owner here with `startTransition`).
- Post-login finance hydrate (`Promise.all` of cashflow/savings/insurance/expenses) started immediately on `user.id`, competing with navigation to `/hub`.
- Hub first paint waited on membership entitlement for lock state; account tools shipped in the same critical chunk.

### 3. iPhone / Safari accessibility (prior incident)

Documented in PR #114 / `docs/auth-cookie-recovery.md`: oversized `sb-*-auth-token*` cookies → CDN **HTTP 494** / browser **ERR_INVALID_URL**. This PR **preserves** pre-persist cookie size guards, avatar Storage upload (no Base64 in auth metadata), and Remember Me `maxAge` behavior.

## Changes in this branch

- Merge / preserve PR #114 auth cookie recovery + avatar Storage path.
- `authReady` + `src/lib/auth-session-gate.ts` — gate membership, reminders, admin, finance.
- Skip redundant token recovery when sign-in already returns a session.
- Paint login form immediately; single redirect after session establishment.
- Defer finance hydrate off auth routes; schedule with `requestIdleCallback`.
- Soft-handle 401 in reminders (no Unauthorized toast).
- Hub shell Suspense skeleton; lazy-load account tools; don’t block hub on entitlement.

## Before / after timings

### Production baseline (before deploy of this PR)

Measured from this Cloud Agent environment (network to Vercel `iad1`), **document load only** (not full browser login with credentials):

| Step | Result |
| --- | --- |
| `GET /login` TTFB | **~77 ms** |
| `GET /login` total transfer | **~77 ms** / 37 635 bytes (prerender HIT) |
| `GET /` TTFB | **~65–73 ms** |
| Unauthenticated entitlement | **~169 ms** → 401 Unauthorized |
| Unauthenticated reminders | 401 Unauthorized (toast risk when client believed it had a user) |

Full interactive login (password → hub paint) **cannot be honestly claimed** from this agent without production credentials and a browser session. Owner should re-measure on Preview after deploy using DevTools Performance / Network:

| Metric | Target | How to measure |
| --- | --- | --- |
| Login page interactive | &lt; 1 s | Time to form usable (no blocking spinner) |
| Authentication | ~1–2 s | Submit → `SIGNED_IN` / session cookie set |
| Hub shell | ~1–2 s | First hub launcher paint after redirect |
| Total | &lt; 3 s | Submit → hub shell under normal network |

### Local / static verification after this PR

| Check | Result |
| --- | --- |
| `node --test scripts/auth-login-performance.test.mjs` | Pass |
| `node --test scripts/auth-avatar-cookie-regression.test.mjs` | Pass |
| `npx tsx --test scripts/profile-avatar-auth.test.mjs` | Pass |
| `npm run typecheck` | Pass |
| `npm run build` | Pass (Next.js 16.2.6) |
| Production logged-out `/login` smoke (Chrome) | Form ~350 ms; no protected `/api/*`; no Unauthorized toast (baseline before this Preview) |

## Safety / non-goals

- Does **not** bypass RLS, membership gates, or auth checks.
- Does **not** modify production DB, DNS, or domain settings.
- Does **not** merge/deploy to production without owner approval.
- Preserves Remember Me, password reset, signup, logout, and user-scoped finance cache keys (`cashflowStorageKey(userId)`).

## Rollback

1. Revert this PR branch / close the Preview deployment.
2. If only performance commits need rollback but cookie recovery must stay, revert commits after the `fix/auth-session-recovery` merge point.
3. Affected browsers with oversized cookies still need site-data clear (see `docs/auth-cookie-recovery.md`) — middleware cannot recover CDN 494.
