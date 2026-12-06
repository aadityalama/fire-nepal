/**
 * Real AAL2 step-up for sensitive operations.
 *
 * Never forges AAL2. When MFA is enrolled and the session is AAL1, callers must
 * complete Auth `mfa.challenge` + `mfa.verify` (TOTP) before proceeding.
 * Passkey register/delete remains Auth-enforced via `requirePasskeyManagementAAL`.
 */

import {
  getMfaAssurance,
  sessionIsAal2,
  sessionNeedsMfaChallenge,
  type MfaAssurance,
} from "@/lib/auth/mfa";

export type SensitiveAction =
  | "passkey_register"
  | "passkey_delete"
  | "passkey_rename"
  | "password_change"
  | "email_change"
  | "admin_destructive";

export type Aal2StepUpRequirement =
  | { status: "ok"; reason: "aal2_session" | "no_mfa_enrolled" }
  | { status: "challenge_required"; reason: "mfa_enrolled_aal1"; aal: MfaAssurance }
  | { status: "blocked"; reason: "unknown_assurance"; aal: MfaAssurance };

export function evaluateAal2StepUp(aal: MfaAssurance): Aal2StepUpRequirement {
  if (sessionIsAal2(aal)) {
    return { status: "ok", reason: "aal2_session" };
  }
  if (sessionNeedsMfaChallenge(aal)) {
    return { status: "challenge_required", reason: "mfa_enrolled_aal1", aal };
  }
  if (aal.currentLevel === "aal1" || aal.currentLevel === null) {
    // No verified MFA factor → Auth will not require AAL2 for most user updates.
    return { status: "ok", reason: "no_mfa_enrolled" };
  }
  return { status: "blocked", reason: "unknown_assurance", aal };
}

/** Browser helper — reads live Auth assurance (not client flags). */
export async function requireAal2OrChallengeTotp(
  _action: SensitiveAction,
): Promise<Aal2StepUpRequirement> {
  const aal = await getMfaAssurance();
  return evaluateAal2StepUp(aal);
}

export const AAL2_STEP_UP_ACTIONS: readonly SensitiveAction[] = [
  "passkey_register",
  "passkey_delete",
  "passkey_rename",
  "password_change",
  "email_change",
  "admin_destructive",
] as const;
