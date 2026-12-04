/**
 * Safe recovery for oversized / corrupted Supabase auth cookies.
 *
 * Confirmed failure mode: large `user_metadata` (e.g. Base64 avatars) inflates
 * chunked `sb-*-auth-token*` cookies until the Cookie header exceeds CDN/browser
 * limits. Middleware cannot recover requests rejected before they reach the app.
 */

/** Normal sessions are 1–3 chunks. Anything above this is treated as corrupt/oversized. */
export const AUTH_COOKIE_CHUNK_WARN_THRESHOLD = 12;

/**
 * Soft ceiling for auth-token Cookie header bytes (name=value pairs joined).
 * Well under typical CDN / reverse-proxy request-header limits (~16–32 KB total headers).
 */
export const AUTH_COOKIE_HEADER_BYTE_LIMIT = 12_000;

const AUTH_TOKEN_COOKIE_RE = /^sb-[a-z0-9]+-auth-token(?:\.\d+)?$/i;

export type AuthCookiePair = { name: string; value: string };

export type AuthCookieWriteDecision =
  | { ok: true; authCookieCount: number; approxHeaderBytes: number }
  | {
      ok: false;
      reason: "chunk_count" | "header_bytes";
      authCookieCount: number;
      approxHeaderBytes: number;
    };

/** Browser-only latch: set when setAll refuses an oversized auth write. */
let authCookieWriteRejected = false;

export function markAuthCookieWriteRejected(): void {
  authCookieWriteRejected = true;
}

/** Returns true once if a write was refused since the last consume. */
export function consumeAuthCookieWriteRejection(): boolean {
  const rejected = authCookieWriteRejected;
  authCookieWriteRejected = false;
  return rejected;
}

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

export function estimateCookieHeaderBytes(cookies: AuthCookiePair[]): number {
  if (cookies.length === 0) return 0;
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ").length;
}

/** Merge existing + incoming cookies, keep only Supabase auth-token chunks. */
export function mergeAuthTokenCookies(
  existing: AuthCookiePair[],
  incoming: AuthCookiePair[],
): AuthCookiePair[] {
  const map = new Map<string, string>();
  for (const c of existing) {
    if (isSupabaseAuthTokenCookieName(c.name)) map.set(c.name, c.value);
  }
  for (const c of incoming) {
    if (!isSupabaseAuthTokenCookieName(c.name)) continue;
    if (!c.value) map.delete(c.name);
    else map.set(c.name, c.value);
  }
  return [...map.entries()].map(([name, value]) => ({ name, value }));
}

/**
 * Decide whether a proposed auth-cookie write is safe to persist.
 * Call this BEFORE document.cookie / response.cookies.set for auth-token chunks.
 */
export function evaluateAuthCookieWrite(
  existing: AuthCookiePair[],
  incoming: AuthCookiePair[],
): AuthCookieWriteDecision {
  const merged = mergeAuthTokenCookies(existing, incoming);
  const authCookieCount = merged.length;
  const approxHeaderBytes = estimateCookieHeaderBytes(merged);
  if (authCookieCount > AUTH_COOKIE_CHUNK_WARN_THRESHOLD) {
    return { ok: false, reason: "chunk_count", authCookieCount, approxHeaderBytes };
  }
  if (approxHeaderBytes > AUTH_COOKIE_HEADER_BYTE_LIMIT) {
    return { ok: false, reason: "header_bytes", authCookieCount, approxHeaderBytes };
  }
  return { ok: true, authCookieCount, approxHeaderBytes };
}

/**
 * When a proposed auth-cookie write is refused, decide whether to wipe existing
 * auth-token cookies.
 *
 * Wipe only when the *existing* request already exceeds the chunk recovery
 * threshold (corrupt / CDN-risk cookies). Otherwise preserve the current
 * session cookies and skip only the oversized incoming write.
 *
 * Clearing a still-valid session here caused My Profile (/dashboard/*) to lose
 * middleware auth while in-memory client auth (and non-middleware tools) kept
 * working — redirect to /login and a LoginScreen spinner loop on retry.
 */
export function shouldClearAuthCookiesOnWriteRefusal(existing: AuthCookiePair[]): boolean {
  return shouldRecoverOversizedAuthCookies(existing.map((c) => c.name));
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
 * Browser-only size report for auth cookies. Never returns cookie values or JWTs.
 * Pasteable from DevTools after the page can load (not during HTTP 494).
 */
export function measureAuthCookiesWithoutSecrets(): {
  authCookieCount: number;
  approxAuthHeaderBytes: number;
  cookieNames: string[];
  exceedsChunkThreshold: boolean;
  exceedsHeaderLimit: boolean;
} {
  if (typeof document === "undefined") {
    return {
      authCookieCount: 0,
      approxAuthHeaderBytes: 0,
      cookieNames: [],
      exceedsChunkThreshold: false,
      exceedsHeaderLimit: false,
    };
  }
  const pairs: AuthCookiePair[] = document.cookie
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const eq = part.indexOf("=");
      if (eq < 0) return { name: part, value: "" };
      return { name: part.slice(0, eq), value: part.slice(eq + 1) };
    })
    .filter((c) => isSupabaseAuthTokenCookieName(c.name));

  const approxAuthHeaderBytes = estimateCookieHeaderBytes(pairs);
  const authCookieCount = pairs.length;
  return {
    authCookieCount,
    approxAuthHeaderBytes,
    cookieNames: pairs.map((c) => c.name),
    exceedsChunkThreshold: authCookieCount > AUTH_COOKIE_CHUNK_WARN_THRESHOLD,
    exceedsHeaderLimit: approxAuthHeaderBytes > AUTH_COOKIE_HEADER_BYTE_LIMIT,
  };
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
