import {
  PASSKEY_STEP_UP_STORAGE_KEY,
  PASSKEY_STEP_UP_TTL_MS,
} from "@/lib/auth/passkeys-config";

/**
 * Application-layer recent-auth marker for passkey management UI.
 *
 * NOT server-enforced by Supabase Auth (unless the user has MFA enrolled and
 * Auth returns insufficient_aal). See PASSKEY_SECURITY_LIMITATIONS.
 */

export function readPasskeyStepUpAt(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(PASSKEY_STEP_UP_STORAGE_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export function markPasskeyStepUp(now = Date.now()): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(PASSKEY_STEP_UP_STORAGE_KEY, String(now));
  } catch {
    /* private browsing */
  }
}

export function clearPasskeyStepUp(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PASSKEY_STEP_UP_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function isPasskeyStepUpFresh(now = Date.now(), ttlMs = PASSKEY_STEP_UP_TTL_MS): boolean {
  const at = readPasskeyStepUpAt();
  if (at == null) return false;
  return now - at >= 0 && now - at <= ttlMs;
}

/** Remaining ms in the step-up window, or 0. */
export function passkeyStepUpRemainingMs(now = Date.now(), ttlMs = PASSKEY_STEP_UP_TTL_MS): number {
  const at = readPasskeyStepUpAt();
  if (at == null) return 0;
  return Math.max(0, ttlMs - (now - at));
}
