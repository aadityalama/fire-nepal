/**
 * Passkey sign-in vs Authenticator Assurance Level (Supabase Auth).
 *
 * FACT (Auth server, not forgeable in the app):
 * `signInWithPasskey()` issues an **AAL1** session (AMR includes `passkey`), the same
 * assurance class as email+password. It does **not** raise AAL2.
 *
 * If the account has a verified MFA factor (e.g. TOTP), Auth reports
 * `currentLevel: "aal1"` and `nextLevel: "aal2"`. The app must challenge TOTP to
 * reach AAL2. Skipping that challenge would be an application-layer bypass of MFA
 * policy and is intentionally unsupported.
 *
 * Direct Face ID → workspace (no TOTP) is therefore only secure/supported when
 * Auth reports that MFA is not required for the session (`sessionNeedsMfaChallenge`
 * is false) — typically accounts without an enrolled MFA factor.
 *
 * Passkey register/delete remains Auth-enforced at AAL2 once MFA is enrolled.
 */

import type { MfaAssurance } from "@/lib/auth/mfa";
import { sessionIsAal2, sessionNeedsMfaChallenge } from "@/lib/auth/mfa";

export type PrimaryAuthMethod = "password" | "passkey";

export type PasskeySignInWorkspaceGate =
  | {
      outcome: "open_workspace";
      reason: "aal2_session" | "no_mfa_enrolled";
    }
  | {
      outcome: "require_totp_challenge";
      reason: "mfa_enrolled_passkey_is_aal1";
    };

/**
 * Decide post-passkey UI from Auth AAL only — never invents AAL2.
 */
export function evaluatePasskeySignInWorkspaceGate(aal: MfaAssurance): PasskeySignInWorkspaceGate {
  if (sessionIsAal2(aal)) {
    return { outcome: "open_workspace", reason: "aal2_session" };
  }
  if (sessionNeedsMfaChallenge(aal)) {
    return { outcome: "require_totp_challenge", reason: "mfa_enrolled_passkey_is_aal1" };
  }
  return { outcome: "open_workspace", reason: "no_mfa_enrolled" };
}

/** Same gate used after password or passkey primary auth. */
export function evaluatePrimaryAuthWorkspaceGate(aal: MfaAssurance): PasskeySignInWorkspaceGate {
  return evaluatePasskeySignInWorkspaceGate(aal);
}

export function totpChallengeCopyAfterPrimaryAuth(method: PrimaryAuthMethod): {
  title: string;
  intro: string;
  submitLabel: string;
} {
  if (method === "passkey") {
    return {
      title: "Authenticator code required",
      intro:
        "Face ID / passkey verified. This account also has authenticator 2FA — enter the 6-digit code to finish signing in. Supabase Auth treats passkeys as AAL1, so the authenticator step cannot be skipped.",
      submitLabel: "Finish sign-in",
    };
  }
  return {
    title: "Enter the 6-digit code from your authenticator app",
    intro: "Authenticator required to finish signing in.",
    submitLabel: "Continue",
  };
}

/** Stable copy for docs / Security UI — do not claim passkey alone is AAL2. */
export const PASSKEY_AAL_LIMITATION = {
  passkeySessionIsAal1:
    "Supabase Auth issues AAL1 after signInWithPasskey(); passkeys do not currently satisfy AAL2.",
  totpStillRequiredWhenMfaEnrolled:
    "Accounts with a verified TOTP factor must complete a TOTP challenge after passkey sign-in before the session is AAL2.",
  noAppBypass:
    "FIRE Nepal does not forge AAL2, skip MFA challenges, or weaken Auth server enforcement for passkey management.",
  futureAuthSetting:
    "If Supabase adds a project setting for passkeys to satisfy AAL2, revisit this gate — until then keep TOTP after passkey when nextLevel is aal2.",
} as const;
