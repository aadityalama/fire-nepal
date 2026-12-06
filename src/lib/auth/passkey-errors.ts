/**
 * Map Supabase / WebAuthn passkey errors to user-facing copy.
 */

export function isPasskeyUserCancellation(error: unknown): boolean {
  const name = typeof (error as { name?: unknown })?.name === "string" ? (error as { name: string }).name : "";
  const code = typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "";
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const lower = message.toLowerCase();
  return (
    name === "NotAllowedError" ||
    code === "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY" ||
    lower.includes("notallowederror") ||
    lower.includes("the operation either timed out or was not allowed") ||
    lower.includes("user cancelled") ||
    lower.includes("user canceled") ||
    lower.includes("cancelled by the user") ||
    lower.includes("canceled by the user") ||
    lower.includes("request is not allowed")
  );
}

export function mapPasskeyError(error: unknown, context: "sign-in" | "register" | "manage" = "sign-in"): string {
  if (isPasskeyUserCancellation(error)) {
    if (context === "register") return "Passkey registration was cancelled.";
    if (context === "manage") return "Passkey action was cancelled.";
    return "Passkey sign-in was cancelled.";
  }

  const code = typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "";
  const status = typeof (error as { status?: unknown })?.status === "number" ? (error as { status: number }).status : 0;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const lower = message.toLowerCase();

  if (code === "passkey_disabled" || (lower.includes("passkey") && lower.includes("disabled"))) {
    return "Passkey sign-in is not enabled on this environment yet. Use email and password.";
  }
  if (code === "too_many_passkeys") {
    return "You have reached the maximum number of passkeys for this account. Remove one before adding another.";
  }
  if (code === "webauthn_credential_exists") {
    return "This authenticator is already registered to your account.";
  }
  if (code === "webauthn_credential_not_found") {
    return "No matching passkey was found for this account. Try another device or use email and password.";
  }
  if (code === "webauthn_challenge_not_found" || code === "webauthn_challenge_expired") {
    return "The passkey challenge expired. Please try again.";
  }
  if (code === "webauthn_verification_failed") {
    return "Passkey verification failed. Please try again.";
  }
  if (code === "email_not_confirmed" || lower.includes("email not confirmed")) {
    return "Email not verified. Please confirm your email, then try signing in again.";
  }
  if (code === "user_banned" || lower.includes("banned")) {
    return "This account is unavailable. Contact support if you need help.";
  }
  if (code === "insufficient_aal") {
    return "Additional verification is required before changing passkeys. Sign in again and retry.";
  }
  if (lower.includes("browser does not support webauthn") || lower.includes("publickeycredential")) {
    return "This browser does not support passkeys. Use email and password instead.";
  }
  if (
    lower.includes("failed to fetch") ||
    lower.includes("network") ||
    lower.includes("load failed") ||
    (typeof navigator !== "undefined" && navigator.onLine === false)
  ) {
    return "Network connection issue. Check your internet connection and try again.";
  }
  if (status >= 500 || lower.includes("server") || lower.includes("service unavailable")) {
    return "Server unavailable. Please try again in a moment.";
  }
  if (lower.includes("session") && (lower.includes("missing") || lower.includes("expired"))) {
    return "Your session expired. Sign in with your password, then try again.";
  }

  return message || (context === "sign-in" ? "Passkey sign-in failed. Please try again." : "Passkey action failed. Please try again.");
}
