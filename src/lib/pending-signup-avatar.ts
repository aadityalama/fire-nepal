import { isDataImageUrl, PROFILE_AVATAR_PENDING_MAX_CHARS } from "@/lib/profile-avatar";

/** Temporary browser-only stash for signup photo until email verification completes. Never cookies. */
export const PENDING_SIGNUP_AVATAR_KEY = "fire-nepal-pending-signup-avatar-v1";

export type SavePendingSignupAvatarResult =
  | { ok: true }
  | { ok: false; error: "quota" | "too_large" | "invalid" };

export function savePendingSignupAvatar(dataUrl: string | null | undefined): SavePendingSignupAvatarResult {
  if (typeof window === "undefined") return { ok: true };
  try {
    if (!dataUrl) {
      window.sessionStorage.removeItem(PENDING_SIGNUP_AVATAR_KEY);
      return { ok: true };
    }
    if (!isDataImageUrl(dataUrl)) {
      window.sessionStorage.removeItem(PENDING_SIGNUP_AVATAR_KEY);
      return { ok: false, error: "invalid" };
    }
    if (dataUrl.length > PROFILE_AVATAR_PENDING_MAX_CHARS) {
      window.sessionStorage.removeItem(PENDING_SIGNUP_AVATAR_KEY);
      return { ok: false, error: "too_large" };
    }
    window.sessionStorage.setItem(PENDING_SIGNUP_AVATAR_KEY, dataUrl);
    return { ok: true };
  } catch {
    try {
      window.sessionStorage.removeItem(PENDING_SIGNUP_AVATAR_KEY);
    } catch {
      /* */
    }
    return { ok: false, error: "quota" };
  }
}

export function loadPendingSignupAvatar(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_SIGNUP_AVATAR_KEY);
    if (!raw || !isDataImageUrl(raw) || raw.length > PROFILE_AVATAR_PENDING_MAX_CHARS) return null;
    return raw;
  } catch {
    return null;
  }
}

export function clearPendingSignupAvatar(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PENDING_SIGNUP_AVATAR_KEY);
  } catch {
    /* */
  }
}
