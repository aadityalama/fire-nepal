/**
 * Origin used in Supabase `redirectTo` / `emailRedirectTo` (password reset, sign-up, resend).
 *
 * In production, set `NEXT_PUBLIC_SITE_URL` to your canonical HTTPS origin (e.g.
 * `https://firenepal.com`) so links in emails always point at the live site. If unset,
 * the browser falls back to `window.location.origin` (fine for local / Preview).
 */
export function getPublicSiteOrigin(): string {
  const raw =
    typeof process !== "undefined" && process.env.NEXT_PUBLIC_SITE_URL
      ? process.env.NEXT_PUBLIC_SITE_URL.trim()
      : "";
  if (raw) {
    return raw.replace(/\/+$/, "");
  }
  if (typeof window !== "undefined") {
    return window.location.origin;
  }
  return "";
}

function isNonProductionVercelRuntime(): boolean {
  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase();
  return Boolean(vercelEnv && vercelEnv !== "production");
}

function isPreviewLikeBrowserHost(hostname: string): boolean {
  return (
    hostname.endsWith(".vercel.app") ||
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname.endsWith(".localhost")
  );
}

/**
 * Browser origin for auth emailRedirectTo + registration notify fetches.
 * On Preview / local hosts, ALWAYS prefer `window.location.origin` so verification
 * callbacks and outbox release hit this deployment — not Production via NEXT_PUBLIC_SITE_URL.
 */
export function getAuthRuntimeOrigin(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    if (isPreviewLikeBrowserHost(window.location.hostname) || isNonProductionVercelRuntime()) {
      return window.location.origin;
    }
  }
  return getPublicSiteOrigin() || (typeof window !== "undefined" ? window.location.origin : "");
}

/**
 * Same-origin base for Supabase auth redirects when running in a Route Handler.
 * On Vercel Preview/Development, prefer the incoming request origin so auth stays
 * on the Preview deployment (NEXT_PUBLIC_SITE_URL often points at Production).
 */
export function getSiteOriginForServerAuthRedirect(request: Request): string {
  if (isNonProductionVercelRuntime()) {
    return new URL(request.url).origin;
  }
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim() ?? "";
  if (raw) {
    return raw.replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
}
