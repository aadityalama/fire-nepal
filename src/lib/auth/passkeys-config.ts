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
 * Controlled HTTPS test host.
 *
 * Shared production Auth project: keep RP ID `firenepal.com` and add this host as an
 * origin (subdomain of the RP ID). The OS passkey picker then shows `firenepal.com`.
 *
 * Dedicated staging Auth project (PR #121 preferred): set Auth RP ID to this host so
 * the native picker shows `passkey-staging.firenepal.com` instead of production.
 * Changing RP ID invalidates passkeys registered under the old ID — re-register.
 * Do not use `*.vercel.app` (RP ID / origin mismatch).
 */
export const FIRE_PASSKEY_CONTROLLED_TEST_HOST = "passkey-staging.firenepal.com" as const;
export const FIRE_PASSKEY_RP_ORIGINS_CONTROLLED_TEST = [
  `https://${FIRE_PASSKEY_CONTROLLED_TEST_HOST}`,
] as const;

export const FIRE_PASSKEY_RP_DISPLAY_NAME_STAGING = "FIRE Nepal Staging" as const;

/**
 * Expected Auth RP ID for a *dedicated* staging Supabase project serving the
 * controlled test host. Native OS pickers display this RP ID (not the full URL path).
 */
export const FIRE_PASSKEY_RP_ID_DEDICATED_STAGING = FIRE_PASSKEY_CONTROLLED_TEST_HOST;

/** @deprecated Prefer FIRE_PASSKEY_RP_ID_DEDICATED_STAGING for dedicated staging Auth. */
export const FIRE_PASSKEY_RP_ID_STAGING = FIRE_PASSKEY_RP_ID_DEDICATED_STAGING;
/** @deprecated Prefer FIRE_PASSKEY_RP_ORIGINS_CONTROLLED_TEST. */
export const FIRE_PASSKEY_RP_ORIGINS_STAGING = FIRE_PASSKEY_RP_ORIGINS_CONTROLLED_TEST;

/**
 * Explain what the OS passkey sheet should show for a given page hostname.
 * App code cannot override Auth Dashboard `webauthn_rp_id` — this is guidance only.
 */
export function expectedWebAuthnRpIdForHostname(hostname: string): {
  expectedRpId: string;
  displayName: string;
  whyPickerShowsDomain: string;
} {
  const host = hostname.trim().toLowerCase();
  if (host === "localhost" || host === "127.0.0.1") {
    return {
      expectedRpId: FIRE_PASSKEY_RP_ID_LOCAL,
      displayName: FIRE_PASSKEY_RP_DISPLAY_NAME,
      whyPickerShowsDomain:
        "Local Auth should use RP ID localhost. The OS picker shows that RP ID.",
    };
  }
  if (host === FIRE_PASSKEY_CONTROLLED_TEST_HOST) {
    return {
      expectedRpId: FIRE_PASSKEY_RP_ID_DEDICATED_STAGING,
      displayName: FIRE_PASSKEY_RP_DISPLAY_NAME_STAGING,
      whyPickerShowsDomain:
        "On a dedicated staging Auth project, set Relying Party ID to passkey-staging.firenepal.com so the native picker does not show production firenepal.com. Shared-project tests that keep RP ID firenepal.com will still show firenepal.com (correct for that Auth config).",
    };
  }
  return {
    expectedRpId: FIRE_PASSKEY_RP_ID_PRODUCTION,
    displayName: FIRE_PASSKEY_RP_DISPLAY_NAME,
    whyPickerShowsDomain:
      "Production Auth RP ID is firenepal.com. The OS passkey picker always displays the Auth Relying Party ID, not a custom app title alone.",
  };
}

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
  passkeySignInIsAal1:
    "signInWithPasskey() creates an AAL1 session. When TOTP MFA is enrolled, Auth still requires a TOTP challenge for AAL2 — the app must not skip it.",
  osPickerShowsRpId:
    "The native passkey sheet shows Supabase Auth webauthn_rp_id (e.g. firenepal.com). For dedicated staging Auth, set rp_id to passkey-staging.firenepal.com so the picker matches staging.",
  optionBUvStop:
    "Option B (passkey→Dashboard without login TOTP) is blocked: Auth does not expose verified user verification in trusted session claims (UserVerification preferred; UV absent from AMR/JWT). Server flag FIRE_PASSKEY_LOGIN_POLICY_ENABLED stays off in Production.",
} as const;
