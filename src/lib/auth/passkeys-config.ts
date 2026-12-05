/**
 * FIRE Nepal passkey (WebAuthn) feature configuration.
 *
 * Native Supabase Auth passkeys are beta. The app feature flag is OFF by default
 * and must stay off in production until hosted Auth settings are explicitly approved.
 *
 * SECURITY MODEL (management):
 * Passkey register/delete is gated in the app behind verified TOTP MFA + AAL2.
 * Once MFA is enrolled, Supabase Auth server-enforces AAL2 via
 * `requirePasskeyManagementAAL` (`HasMFAEnabled()`). Residual risk: if Auth
 * Passkeys are enabled project-wide, accounts *without* MFA can still be targeted
 * via direct Auth API with a stolen AAL1 JWT — keep Auth Passkeys off until that
 * residual is accepted or Auth adds a non-MFA gate.
 *
 * SHARED PROJECT CONSTRAINT:
 * FIRE Nepal uses the existing Supabase project (Free Plan project limit — do not
 * create a second Auth project). Application flags + allowlists do NOT isolate
 * Auth endpoints. See docs/auth/passkeys-existing-project-isolation.md.
 */

/** Production WebAuthn relying party (stable — changing RP ID invalidates all passkeys). */
export const FIRE_PASSKEY_RP_ID_PRODUCTION = "firenepal.com" as const;

/** Exact production origins only — never wildcards, never *.vercel.app. */
export const FIRE_PASSKEY_RP_ORIGINS_PRODUCTION = [
  "https://firenepal.com",
  "https://www.firenepal.com",
] as const;

export const FIRE_PASSKEY_RP_DISPLAY_NAME = "FIRE Nepal" as const;

/** Local Auth (localhost). Preview *.vercel.app cannot share production RP ID. */
export const FIRE_PASSKEY_RP_ID_LOCAL = "localhost" as const;
export const FIRE_PASSKEY_RP_ORIGINS_LOCAL = ["http://localhost:3000"] as const;

/**
 * Controlled HTTPS test host on the *same* RP ID as production (`firenepal.com`).
 * Must be a subdomain of the RP ID. Do not use `*.vercel.app` (RP ID mismatch).
 * Passkeys registered here remain valid on production hosts with the same RP ID.
 */
export const FIRE_PASSKEY_CONTROLLED_TEST_HOST = "passkey-staging.firenepal.com" as const;
export const FIRE_PASSKEY_RP_ORIGINS_CONTROLLED_TEST = [
  `https://${FIRE_PASSKEY_CONTROLLED_TEST_HOST}`,
] as const;

/** @deprecated Prefer FIRE_PASSKEY_CONTROLLED_TEST_HOST — same host, shared project. */
export const FIRE_PASSKEY_RP_ID_STAGING = FIRE_PASSKEY_CONTROLLED_TEST_HOST;
/** @deprecated Prefer FIRE_PASSKEY_RP_ORIGINS_CONTROLLED_TEST. */
export const FIRE_PASSKEY_RP_ORIGINS_STAGING = FIRE_PASSKEY_RP_ORIGINS_CONTROLLED_TEST;

/**
 * Legacy app-layer password step-up TTL (superseded by MFA AAL2 for management).
 * Kept for any residual callers / tests; do not treat as Auth-enforced.
 */
export const PASSKEY_STEP_UP_TTL_MS = 5 * 60 * 1000;

export const PASSKEY_STEP_UP_STORAGE_KEY = "fire-nepal-passkey-stepup-at";

/**
 * Reversible client feature flag (disabled by default).
 * Set NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED=true only after Auth Passkeys are enabled
 * for the target environment (local / controlled HTTPS host first). Keep false on
 * Vercel Production until explicitly approved.
 */
export function isPasskeysFeatureEnabled(): boolean {
  const raw = (process.env.NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export const PASSKEY_SECURITY_LIMITATIONS = {
  beta: "Supabase Auth passkeys are experimental; the client API may change without notice.",
  mfaRequiredForAuthAal2:
    "Supabase Auth enforces AAL2 for passkey register/delete only after a verified MFA factor exists (HasMFAEnabled). FIRE Nepal requires TOTP enrollment before passkey management in the UI.",
  residualNonMfaApiRisk:
    "If Auth Passkeys are enabled project-wide, accounts without MFA remain callable with a stolen AAL1 JWT for register/delete. Keep Auth Passkeys disabled until that residual is accepted or Auth adds a non-MFA gate.",
  appAllowlistNotAuthIsolation:
    "NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST restricts FIRE Nepal UI only. It cannot block direct Auth passkey APIs once Passkeys are enabled on the shared project.",
  sharedProjectNoSecondAuth:
    "A separate Supabase Auth project is not available (Free Plan project limit). Controlled testing must use the existing FIRE Nepal project with explicit approval before enabling Auth Passkeys.",
  /** @deprecated Prefer mfaRequiredForAuthAal2 — password step-up was UI-only. */
  stepUpNotServerEnforced:
    "Password confirmation before adding or removing passkeys was an application-layer control only. Management now requires verified TOTP MFA + AAL2 (Auth-enforced once MFA is enrolled).",
  noBiometricsStored:
    "FIRE Nepal and Supabase Auth never receive or store Face ID, Touch ID, fingerprint images, or device PINs — only public key credentials.",
  previewOrigins:
    "Vercel Preview hosts (*.vercel.app) are not subdomains of firenepal.com and must not be added to RP origins. Use a firenepal.com subdomain for HTTPS WebAuthn tests.",
} as const;
