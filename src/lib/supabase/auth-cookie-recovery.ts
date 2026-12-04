/**
 * Safe recovery for oversized / corrupted Supabase auth cookies.
 *
 * Confirmed failure mode: large `user_metadata` (e.g. Base64 avatars) inflates
 * chunked `sb-*-auth-token*` cookies until the Cookie header exceeds CDN/browser
 * limits. Middleware cannot recover requests rejected before they reach the app.
 */

/** Normal sessions are 1–3 chunks. Anything above this is treated as corrupt/oversized. */
export const AUTH_COOKIE_CHUNK_WARN_THRESHOLD = 12;

const AUTH_TOKEN_COOKIE_RE = /^sb-[a-z0-9]+-auth-token(?:\.\d+)?$/i;

export function isSupabaseAuthTokenCookieName(name: string): boolean {
  return AUTH_TOKEN_COOKIE_RE.test(name);
}

export function listSupabaseAuthTokenCookieNames(cookieNames: string[]): string[] {
  return cookieNames.filter(isSupabaseAuthTokenCookieName);
}

export function countSupabaseAuthTokenCookies(cookieNames: string[]): number {
  return listSupabaseAuthTokenCookieNames(cookieNames).length;
}

export function shouldRecoverOversizedAuthCookies(cookieNames: string[]): boolean {
  return countSupabaseAuthTokenCookies(cookieNames) > AUTH_COOKIE_CHUNK_WARN_THRESHOLD;
}

/** Clear only Supabase auth-token cookies in the browser. Does not touch other app data. */
export function clearSupabaseAuthTokenCookiesInBrowser(): number {
  if (typeof document === "undefined") return 0;
  const names = document.cookie
    .split(";")
    .map((part) => part.trim().split("=")[0] ?? "")
    .filter(Boolean);
  const targets = listSupabaseAuthTokenCookieNames(names);
  for (const name of targets) {
    document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
  }
  return targets.length;
}

/**
 * Browser procedure when the site is unreachable (CDN rejects oversized Cookie header
 * before Next.js middleware runs):
 *
 * 1. Safari: Settings → Safari → Advanced → Website Data → remove firenepal.com
 *    (or “Remove All Website Data” if needed).
 * 2. Chrome: Site settings → firenepal.com → Clear data (cookies + storage).
 * 3. Re-open https://www.firenepal.com (logged out).
 * 4. Sign in again after metadata/avatar fixes are deployed.
 *
 * Prefer clearing only this site’s data so unrelated browser state is preserved.
 */
export const AUTH_COOKIE_CDN_RECOVERY_STEPS = [
  "If every firenepal.com page fails with ERR_INVALID_URL / Safari invalid address / Load failed, the Cookie header is likely rejected before the app runs.",
  "Clear website data for firenepal.com only (cookies + site storage), then reopen the site logged out.",
  "Sign in again after the avatar/metadata fix is live so a small session is issued.",
] as const;
