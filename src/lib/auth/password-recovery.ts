/**
 * Shared helpers for Supabase Auth password recovery (forgot / reset).
 * Safe for client + server. Recovery tokens and OTPs must never be logged in plaintext.
 */

/** Path after successful recovery link / OTP — set a new password. */
export const PASSWORD_RECOVERY_SET_PATH = "/reset-password?mode=set";

/** Documented target OTP window. Supabase Email OTP expiry is project-wide. */
export const PASSWORD_RECOVERY_OTP_TARGET_MINUTES = 10;

/** Client resend cooldown (matches Supabase’s typical 60s mailer throttle). */
export const PASSWORD_RECOVERY_RESEND_COOLDOWN_SEC = 60;

/** Max recovery email requests per IP per hour. */
export const PASSWORD_RECOVERY_REQUEST_MAX_PER_HOUR = 8;

/** Max OTP verification attempts per email per 15 minutes. */
export const PASSWORD_RECOVERY_VERIFY_MAX_PER_WINDOW = 5;

export const PASSWORD_RECOVERY_VERIFY_WINDOW_MS = 15 * 60_000;

/** Generic copy — never reveal whether an account exists. */
export const PASSWORD_RECOVERY_GENERIC_OK =
  "If an account exists for that address, you will receive a password reset email with a six-digit verification code and a secure reset link.";

export function maskEmailForLogs(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "(invalid)";
  const safeLocal = local.length <= 2 ? "***" : `${local.slice(0, 2)}…`;
  return `${safeLocal}@${domain}`;
}

export function normalizeRecoveryEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function isValidRecoveryEmail(email: string): boolean {
  if (!email.includes("@") || email.length > 254) return false;
  const [local, domain] = email.split("@");
  if (!local || !domain || !domain.includes(".")) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** Build Supabase `redirectTo` for recovery emails (callback → set-password page). */
export function buildPasswordRecoveryRedirectTo(origin: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/auth/callback?next=${encodeURIComponent(PASSWORD_RECOVERY_SET_PATH)}`;
}
