/**
 * Client-side gate for protected API calls.
 * Prevents membership/reminders/finance fetches before the auth bootstrap finishes
 * or when there is no authenticated user — avoiding noisy Unauthorized (401) responses
 * on public auth pages.
 */

export type AuthSessionGateInput = {
  loading: boolean;
  userId: string | null | undefined;
};

export function canCallProtectedUserApis({ loading, userId }: AuthSessionGateInput): boolean {
  return !loading && typeof userId === "string" && userId.length > 0;
}

/** Paths where background finance/admin hydration must not run. */
const AUTH_SURFACE_PREFIXES = [
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/auth/",
] as const;

export function isAuthSurfacePath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return AUTH_SURFACE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

/**
 * True when signInWithPassword already returned a usable session —
 * skip redundant getSession / refreshSession round-trips.
 */
export function sessionFromSignInIsReady(session: { access_token?: string | null; user?: { id?: string } | null } | null | undefined): boolean {
  return Boolean(session?.access_token && session.user?.id);
}

/** Treat 401 Unauthorized from protected APIs as a soft auth miss (no user toast). */
export function isUnauthorizedApiError(status: number, message?: string | null): boolean {
  if (status === 401) return true;
  const lower = (message ?? "").toLowerCase();
  return lower === "unauthorized" || lower.includes("unauthorized");
}
