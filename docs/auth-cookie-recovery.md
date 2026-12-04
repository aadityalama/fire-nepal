# Auth cookie recovery (FIRE Nepal)

## Confirmed production symptom (2026-12-04)

| Probe | Result |
|-------|--------|
| Unauthenticated `https://www.firenepal.com/` (clean client / no victim cookies) | HTTP **200** |
| Same account after login → `/hub` (MacBook Chrome) | HTTP **494 REQUEST_HEADER_TOO_LARGE** (`icn1::wdv2z-1796381518687-f88a3a23f149`) |
| Same affected session on iPhone Chrome → `https://www.firenepal.com/` | **ERR_INVALID_URL** (“This site can’t be reached”) — photo evidence attached to the incident thread |
| Same account on iPhone Safari | Load failed / ERR_INVALID_URL |

Vercel message (desktop): *“The browser sent more header data than this site accepts.”*

This is an **oversized Cookie / request-header** failure, not DNS and not Safari-only. On the affected iPhone the homepage itself fails because the browser attaches the oversized cookies to **every** `firenepal.com` request — a clean probe without those cookies still gets HTTP 200.

## Why oversized headers persist after avatar metadata was reduced (~964 KB → ~152 B)

**Database shrink ≠ browser cookie shrink.**

1. Signup historically stored Base64 photos in Supabase Auth `raw_user_meta_data` / JWT `user_metadata`.
2. `@supabase/ssr` persisted the full session JSON into chunked `sb-*-auth-token*` cookies (~405 chunks / ~1.3 MB Cookie header for a ~964 KB avatar — measured with `@supabase/ssr@0.10.3`).
3. Reducing Auth metadata (or `user_profiles.avatar_url`) on the server **does not rewrite cookies already on the device**.
4. While those stale cookies remain, **every** request from that browser sends the huge Cookie header → Vercel returns **494 before Next.js middleware runs**.
5. Therefore middleware recovery, login-page clear, and token refresh **cannot execute** until site data for `firenepal.com` is cleared (or cookies otherwise removed).
6. After clear + fresh login, a **new** session is small **only if** Auth `raw_user_meta_data` (and JWT claims) are already small. Profile-table-only fixes are insufficient if Auth metadata is still large.

| State | Cookie outcome |
|-------|----------------|
| Small metadata + **new** session | ~1 chunk / ~2 KB |
| Stale browser cookies from old large session | Still ~405 chunks / ~1.3 MB → **494** |
| Metadata cleared in DB but browser not cleared | Still **494** until cookies cleared |
| tokens-only encode but JWT still embeds large metadata | Still huge (measured ~540 chunks) |

## Write-path audit (current branch)

| Path | Puts Base64 into auth metadata / cookies? |
|------|-------------------------------------------|
| `signUp` (`ProductAuthContext`) | **No** — `{ name }` only; photo → Storage / `user_profiles` |
| `signInWithPassword` / `refreshSession` / `verifyOtp` / `exchangeCodeForSession` | Re-persist whatever Auth returns via `setAll` — **safe only if metadata/JWT small** |
| Profile save / `POST /api/profile/avatar` | Client + server optimize to WebP ≤200KB (fit 512×512); HTTPS URL on `user_profiles` only |
| Legacy `POST /api/auth/signup` avatar | Rejects Base64/data URLs in production or when Supabase is configured (no oversized pending-verify cookies) |
| Product auth localStorage mirror | Strips data URLs |
| Browser / server / middleware / callback `setAll` | **Pre-persist size guard** (refuse oversized writes). Clears existing auth-token cookies **only when existing chunk count already exceeds the recovery threshold**; otherwise preserves the working session |
| Middleware recovery | Clears oversized auth-token cookies **only if the request reaches the app** |

### My Profile regression (post-#116)

Refusing an oversized *incoming* refresh write must **not** wipe a still-valid small session. Doing so left the browser Supabase client with an in-memory user (cashflow and other non-middleware tools kept working) while middleware `getUser()` saw no cookies on `/dashboard/profile` → bounce to `/login` and a LoginScreen “Opening your workspace…” spinner loop on re-auth with `next=/dashboard/profile`.

**Not responsible for re-bloat after metadata scrub:** finance records, membership rows, unrelated localStorage (except they cannot fix 494 either).

## App recovery (when the request reaches Next.js)

- Middleware clears only `sb-*-auth-token*` cookies when chunk count exceeds the safe threshold, then redirects once to `/login?auth_recovery=1` (Set-Cookie forwarded).
- Login page also clears oversized auth-token cookies on mount.
- `setAll` refuses oversized auth writes before `document.cookie` / `Set-Cookie`.
- Ordinary network failures do **not** clear sessions.

## CDN / browser recovery (request never reaches the app) — required for current 494 victims

Middleware **cannot** fix a request rejected before it hits Vercel/Next.js.

1. Clear **website data for firenepal.com only** (cookies + site storage).
2. Re-open `https://www.firenepal.com` (logged out) — confirm HTTP 200.
3. Deploy / use a build that never writes Base64 into Auth metadata + has pre-persist guards.
4. Confirm Auth metadata is small (SQL below), then sign in again so a **new small session** is issued.
5. Smoke: Hub, Smart Reminders, membership APIs.

Do **not** delete accounts, profiles, finance, or membership data.

## Safe read-only SQL (verify affected account — do not execute blindly; review email)

Replace the email literal. Read-only; no UPDATE/DELETE.

```sql
-- Read-only size check for one account
SELECT
  u.id,
  u.email,
  octet_length(coalesce(u.raw_user_meta_data::text, '')) AS auth_metadata_bytes,
  length(coalesce(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'avatarUrl', '')) AS auth_avatar_chars,
  left(coalesce(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'avatarUrl', ''), 40) AS auth_avatar_prefix,
  octet_length(coalesce(p.avatar_url, '')) AS profile_avatar_bytes,
  left(coalesce(p.avatar_url, ''), 64) AS profile_avatar_prefix,
  CASE
    WHEN coalesce(p.avatar_url, '') ILIKE 'data:image/%' THEN 'data_url'
    WHEN coalesce(p.avatar_url, '') ILIKE 'https://%' THEN 'https'
    WHEN coalesce(p.avatar_url, '') = '' THEN 'empty'
    ELSE 'other'
  END AS profile_avatar_kind,
  keys.raw_keys
FROM auth.users u
LEFT JOIN public.user_profiles p ON p.id = u.id
CROSS JOIN LATERAL (
  SELECT coalesce(array_agg(k ORDER BY k), ARRAY[]::text[]) AS raw_keys
  FROM jsonb_object_keys(coalesce(u.raw_user_meta_data, '{}'::jsonb)) AS k
) keys
WHERE lower(u.email) = lower('AFFECTED_USER@EXAMPLE.COM');
```

Find any remaining oversized Auth metadata (read-only):

```sql
SELECT
  u.id,
  u.email,
  octet_length(coalesce(u.raw_user_meta_data::text, '')) AS auth_metadata_bytes,
  length(coalesce(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'avatarUrl', '')) AS auth_avatar_chars
FROM auth.users u
WHERE octet_length(coalesce(u.raw_user_meta_data::text, '')) > 4096
   OR length(coalesce(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'avatarUrl', '')) > 500
ORDER BY auth_metadata_bytes DESC
LIMIT 50;
```

**Expected healthy row:** `auth_metadata_bytes` roughly tens–hundreds of bytes; `auth_avatar_chars` = 0 or a short https URL; profile avatar either empty, https, or legacy data_url on **profile only** (profile data URLs do not enter cookies unless copied into Auth metadata).

## Ops scrub (review-only — do NOT run without explicit production approval)

Strips avatar keys from Auth metadata only. Does **not** delete users, profiles, finance, or membership.

```sql
-- REVIEW ONLY — not executed by agents
UPDATE auth.users u
SET raw_user_meta_data = jsonb_strip_nulls(
      (coalesce(u.raw_user_meta_data, '{}'::jsonb) - 'avatar_url' - 'avatarUrl')
      || jsonb_build_object(
           'name',
           nullif(
             coalesce(u.raw_user_meta_data->>'name', u.raw_user_meta_data->>'full_name'),
             ''
           )
         )
    ),
    updated_at = now()
WHERE length(coalesce(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'avatarUrl', '')) > 500
   OR (
        coalesce(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'avatarUrl', '')
        ILIKE 'data:image/%'
      );
```

After scrub: affected browsers must still **clear site data**, then re-login.

## Secure cookie / JWT measurement (no token values)

### A. When the site is stuck on 494

You **cannot** run in-page JS. Use browser UI only:

- Chrome → Site settings → `firenepal.com` → Clear data.
- Or DevTools → Application → Cookies → count `sb-*-auth-token*` names (do not export values). Hundreds of `.N` chunks confirm the failure mode.

### B. After clear, page loads — DevTools console (sizes only)

```js
(() => {
  const re = /^sb-[a-z0-9]+-auth-token(?:\.\d+)?$/i;
  const parts = document.cookie.split(";").map((p) => p.trim()).filter(Boolean);
  const auth = parts
    .map((p) => {
      const i = p.indexOf("=");
      return i < 0 ? { name: p, value: "" } : { name: p.slice(0, i), value: p.slice(i + 1) };
    })
    .filter((c) => re.test(c.name));
  const approxAuthHeaderBytes = auth.map((c) => `${c.name}=${c.value}`).join("; ").length;
  // Never log cookie values or JWTs:
  console.log({
    authCookieCount: auth.length,
    approxAuthHeaderBytes,
    cookieNames: auth.map((c) => c.name),
  });
})();
```

### C. After successful login — session size without secrets

In the app console (or a temporary authenticated probe):

```js
// Requires an already-authenticated page. Do not print tokens.
const { data } = await window.supabase?.auth?.getSession?.()
  ?? { data: { session: null } };
// Prefer using the app's getSupabaseBrowserClient if exposed in your test harness.
const s = data.session;
console.log({
  hasSession: Boolean(s),
  accessTokenChars: s?.access_token?.length ?? 0,
  refreshTokenChars: s?.refresh_token?.length ?? 0,
  userMetadataChars: JSON.stringify(s?.user?.user_metadata ?? {}).length,
  userMetadataKeys: Object.keys(s?.user?.user_metadata ?? {}),
  avatarLooksLikeDataUrl: String(s?.user?.user_metadata?.avatar_url ?? "").startsWith("data:image/"),
});
```

Healthy targets: `authCookieCount` ≤ 3, `approxAuthHeaderBytes` ≪ 12_000, `userMetadataChars` small, `avatarLooksLikeDataUrl` false.

## Remember Me

`@supabase/ssr@0.10.3` hardcodes `maxAge` to 400 days inside its cookie writer after spreading `cookieOptions`. This app uses a custom browser `setAll` that:

- Remember Me **on** → keeps a finite `maxAge` (30 days).
- Remember Me **off** → removes `maxAge` (session cookie).
- Always runs `evaluateAuthCookieWrite` before persist.

## tokens-only encoding (follow-up — not enabled in this PR)

Supported by installed `@supabase/ssr@0.10.3` via `cookies: { encode: "tokens-only" }` on browser + server + middleware clients.

**Not enabled here** because:

1. If the access-token JWT still embeds large `user_metadata`, cookies remain huge (measured).
2. Experimental API; requires coordinated client/server migration and `getUser()`/`getClaims()` discipline.
3. Permanent fix is never storing images in auth metadata + Storage URLs for avatars + pre-persist guards.

Track as a separate hardening PR after production metadata is confirmed small for all users.

## Preview vs production alias

| URL | Role |
|-----|------|
| `https://fire-nepal-git-fix-auth-sess-35225c-raj-kumar-ghalan-s-projects.vercel.app` | PR #114 **Preview** (Vercel Deployment Protection / SSO may block anonymous probes) |
| `https://fire-nepal.vercel.app` | Production project **alias** — do not treat as Preview |
| `https://www.firenepal.com` | Production custom domain |
