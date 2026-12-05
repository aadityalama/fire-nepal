/**
 * Experimental Face ID / passkey allowlist for the shared FIRE Nepal Supabase project.
 *
 * App-layer only: when `NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST` is non-empty, only listed
 * emails may use Security Dashboard passkey management UI (register / rename / remove).
 *
 * IMPORTANT: This does NOT isolate Supabase Auth. Enabling Passkeys in the hosted
 * project is project-wide — Auth registration endpoints remain reachable with a
 * valid JWT for any user (especially accounts without MFA). Keep Auth Passkeys
 * disabled until that residual risk is explicitly approved.
 *
 * Semantics:
 * - Feature flag OFF → no passkey UI / client experimental opt-in.
 * - Feature flag ON + empty allowlist → all authenticated users (production go-live).
 * - Feature flag ON + non-empty allowlist → only listed emails can manage passkeys.
 */

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Parse comma/space/semicolon-separated emails from the public env var.
 * Empty / unset → no allowlist restriction (when the feature flag is on).
 */
export function parsePasskeyAllowlist(
  raw: string | undefined = process.env.NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST,
): string[] {
  if (!raw || !raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\s]+/)) {
    const email = normalizeEmail(part);
    if (!email || !email.includes("@")) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

/** True when an allowlist is configured (experimental / controlled testing). */
export function isPasskeyAllowlistActive(
  raw: string | undefined = process.env.NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST,
): boolean {
  return parsePasskeyAllowlist(raw).length > 0;
}

/**
 * Whether this account may use passkey management UI.
 * When no allowlist is set, all accounts are eligible (subject to feature flag + MFA).
 */
export function isEmailAllowedForPasskeyManagement(
  email: string | null | undefined,
  raw: string | undefined = process.env.NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST,
): boolean {
  const list = parsePasskeyAllowlist(raw);
  if (list.length === 0) return true;
  if (!email) return false;
  return list.includes(normalizeEmail(email));
}
