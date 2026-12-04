# Auth cookie recovery (FIRE Nepal)

## Confirmed failure mode

Signup previously stored Base64 profile photos in Supabase `user_metadata`. `@supabase/ssr` persists the session (user + tokens by default) into chunked `sb-*-auth-token*` cookies (max ~3180 bytes per chunk).

Measured with `@supabase/ssr@0.10.3` chunker (synthetic session JSON):

| Payload | Chunks | Approx Cookie header |
|---------|--------|----------------------|
| Small metadata | 1 | ~2 KB |
| ~964 KB Base64 avatar in `user_metadata` | **405** | **~1.3 MB** |
| Metadata cleared (~152 B) + new session | 1 | ~2 KB |
| tokens-only but JWT embeds large metadata | 540 | ~1.7 MB |

Browsers/CDNs reject oversized Cookie headers → Safari “Load failed” / invalid address, Chrome `ERR_INVALID_URL`, Hub/tools appear to break the whole site until site data is cleared.

**Unauthenticated probes return HTTP 200** because they do not send the victim browser’s cookies.

## App recovery (when the request reaches Next.js)

- Middleware clears only `sb-*-auth-token*` cookies when chunk count exceeds the safe threshold, then redirects once to `/login?auth_recovery=1` (Set-Cookie forwarded).
- Login page also clears oversized auth-token cookies on mount.
- Ordinary network failures do **not** clear sessions.

## CDN / browser recovery (request never reaches the app)

Middleware cannot fix a request rejected before it hits Vercel/Next.js.

1. Clear **website data for firenepal.com only** (cookies + site storage).
2. Re-open `https://www.firenepal.com` (logged out).
3. Sign in again after the avatar/metadata fix is deployed so a small session is issued.

## Remember Me

`@supabase/ssr@0.10.3` hardcodes `maxAge` to 400 days inside its cookie writer after spreading `cookieOptions`. This app uses a custom browser `cookies.setAll` that:

- Remember Me **on** → keeps a finite `maxAge` (30 days).
- Remember Me **off** → removes `maxAge` (session cookie).

## tokens-only encoding (follow-up — not enabled in this PR)

Supported by installed `@supabase/ssr@0.10.3` via `cookies: { encode: "tokens-only" }` on browser + server + middleware clients.

**Not enabled here** because:

1. If the access-token JWT still embeds large `user_metadata`, cookies remain huge (measured).
2. Experimental API; requires coordinated client/server migration and `getUser()`/`getClaims()` discipline.
3. Permanent fix is never storing images in auth metadata + Storage URLs for avatars.

Track as a separate hardening PR after production metadata is confirmed small for all users.
