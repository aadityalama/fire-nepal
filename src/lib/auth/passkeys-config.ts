/**
 * FIRE Nepal passkey (WebAuthn) feature configuration.
 *
 * Native Supabase Auth passkeys are beta. The app feature flag is OFF by default
 * and must stay off in production until hosted Auth settings are explicitly approved.
 *
 * SECURITY LIMITATION — recent authentication:
 * Supabase Auth does NOT require recent re-authentication / AAL2 for passkey
 * registration or deletion unless the user already has a verified MFA factor enrolled.
 * FIRE Nepal’s password step-up before add/remove is an application-layer control only.
 * It is NOT a server-enforced Auth guarantee: a stolen access token can still call
 * Auth passkey endpoints directly. Do not describe the step-up UI as server-enforced.
 */

/** Production WebAuthn relying party (stable — changing RP ID invalidates all passkeys). */
export const FIRE_PASSKEY_RP_ID_PRODUCTION = "firenepal.com" as const;

/** Exact production origins only — never wildcards, never *.vercel.app. */
export const FIRE_PASSKEY_RP_ORIGINS_PRODUCTION = [
  "https://firenepal.com",
  "https://www.firenepal.com",
] as const;

export const FIRE_PASSKEY_RP_DISPLAY_NAME = "FIRE Nepal" as const;

/** Local / staging Auth (localhost). Preview *.vercel.app cannot share production RP ID. */
export const FIRE_PASSKEY_RP_ID_LOCAL = "localhost" as const;
export const FIRE_PASSKEY_RP_ORIGINS_LOCAL = ["http://localhost:3000"] as const;

/** App-layer step-up window after password confirmation (not Auth-enforced). */
export const PASSKEY_STEP_UP_TTL_MS = 5 * 60 * 1000;

export const PASSKEY_STEP_UP_STORAGE_KEY = "fire-nepal-passkey-stepup-at";

/**
 * Reversible client feature flag (disabled by default).
 * Set NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=true only after Auth Passkeys are enabled
 * for the target environment (local/staging first).
 */
export function isPasskeysFeatureEnabled(): boolean {
  const raw = (process.env.NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export const PASSKEY_SECURITY_LIMITATIONS = {
  beta: "Supabase Auth passkeys are experimental; the client API may change without notice.",
  stepUpNotServerEnforced:
    "Password confirmation before adding or removing passkeys is enforced by FIRE Nepal’s UI only. Supabase Auth does not require recent authentication for these operations unless MFA (AAL2) is enrolled.",
  noBiometricsStored:
    "FIRE Nepal and Supabase Auth never receive or store Face ID, Touch ID, fingerprint images, or device PINs — only public key credentials.",
  previewOrigins:
    "Vercel Preview hosts (*.vercel.app) are not subdomains of firenepal.com and must not be added to production RP origins.",
} as const;
