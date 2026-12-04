/** Profile avatar validation — never put Base64/data URLs into auth metadata. */

export const PROFILE_AVATAR_BUCKET = "profile_avatars";
export const PROFILE_AVATAR_MAX_BYTES = 5 * 1024 * 1024;
/** Soft cap for temporary pending signup photo in sessionStorage (not cookies). */
export const PROFILE_AVATAR_PENDING_MAX_CHARS = 7_000_000;
export const PROFILE_AVATAR_ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp"] as const;
export const PROFILE_AVATAR_ALLOWED_MIME_SET = new Set<string>(PROFILE_AVATAR_ALLOWED_MIME);

export function isDataImageUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  return value.trim().toLowerCase().startsWith("data:image/");
}

export function isHttpsImageUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  const t = value.trim();
  if (!t.startsWith("https://")) return false;
  try {
    const u = new URL(t);
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Avatars persisted in product auth mirror / UI context.
 * Allows existing https URLs; strips data URLs so browser storage cannot re-bloat.
 */
export function sanitizeAvatarForClientMirror(value: string | null | undefined): string | null {
  if (!value) return null;
  const t = value.trim();
  if (isHttpsImageUrl(t)) return t;
  return null;
}

/**
 * Values allowed for new writes to `user_profiles.avatar_url`.
 * Existing data URLs may remain in DB (do not delete) but new writes must be https.
 */
export function sanitizeAvatarUrlForProfileWrite(value: string | null | undefined): string | null {
  if (value == null) return null;
  const t = value.trim();
  if (!t) return null;
  if (isHttpsImageUrl(t)) return t;
  if (isDataImageUrl(t)) {
    throw new Error("Profile photos must be uploaded to secure storage (HTTPS URL). Data URLs are not allowed.");
  }
  throw new Error("Profile photo URL must be an https:// image URL.");
}

export function profileAvatarObjectPath(userId: string, ext: string): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "jpg";
  return `${userId}/avatar.${safeExt}`;
}

export function mimeToExt(mime: string): string {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}

/** Browser helper: turn a validated data URL into a File for multipart upload. */
export async function dataImageUrlToFile(dataUrl: string, filename = "avatar"): Promise<File | null> {
  if (typeof window === "undefined") return null;
  const trimmed = dataUrl.trim();
  if (!isDataImageUrl(trimmed) || trimmed.length > PROFILE_AVATAR_PENDING_MAX_CHARS) return null;
  try {
    const res = await fetch(trimmed);
    const blob = await res.blob();
    if (!PROFILE_AVATAR_ALLOWED_MIME_SET.has(blob.type)) return null;
    if (blob.size <= 0 || blob.size > PROFILE_AVATAR_MAX_BYTES) return null;
    const ext = mimeToExt(blob.type);
    return new File([blob], `${filename}.${ext}`, { type: blob.type });
  } catch {
    return null;
  }
}
