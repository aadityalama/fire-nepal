/** Profile avatar validation — never put Base64/data URLs into auth metadata. */

export const PROFILE_AVATAR_BUCKET = "profile_avatars";
/** Original picker / upload input ceiling (before client optimization). */
export const PROFILE_AVATAR_MAX_BYTES = 5 * 1024 * 1024;
/** Longest edge after optimization (fit inside square, aspect preserved). */
export const PROFILE_AVATAR_MAX_EDGE_PX = 512;
/** Adaptive WebP target band after optimization. */
export const PROFILE_AVATAR_TARGET_MIN_BYTES = 50 * 1024;
export const PROFILE_AVATAR_TARGET_MAX_BYTES = 150 * 1024;
/** Hard ceiling for optimized avatar bytes (client + server). */
export const PROFILE_AVATAR_OPTIMIZED_MAX_BYTES = 200 * 1024;
export const PROFILE_AVATAR_OUTPUT_MIME = "image/webp" as const;
/**
 * Soft cap for temporary pending signup photo in sessionStorage (not cookies).
 * Sized for optimized WebP (≤200KB binary ≈ ~270KB base64) with headroom.
 */
export const PROFILE_AVATAR_PENDING_MAX_CHARS = 400_000;
/** Reject absurd decoded rasters before / during processing (decompression bomb guard). */
export const PROFILE_AVATAR_MAX_DECODE_EDGE_PX = 8_192;
export const PROFILE_AVATAR_MAX_INPUT_PIXELS = 40_000_000;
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

/** Browser helper: turn a validated (preferably optimized) data URL into a File for multipart upload. */
export async function dataImageUrlToFile(dataUrl: string, filename = "avatar"): Promise<File | null> {
  if (typeof window === "undefined") return null;
  const trimmed = dataUrl.trim();
  if (!isDataImageUrl(trimmed) || trimmed.length > PROFILE_AVATAR_PENDING_MAX_CHARS) return null;
  try {
    const res = await fetch(trimmed);
    const blob = await res.blob();
    if (!PROFILE_AVATAR_ALLOWED_MIME_SET.has(blob.type)) return null;
    // Optimized WebP should be ≤200KB; allow up to original 5MB only as a safety net.
    const maxBytes =
      blob.type === PROFILE_AVATAR_OUTPUT_MIME
        ? PROFILE_AVATAR_OPTIMIZED_MAX_BYTES
        : PROFILE_AVATAR_MAX_BYTES;
    if (blob.size <= 0 || blob.size > maxBytes) return null;
    const ext = mimeToExt(blob.type);
    return new File([blob], `${filename}.${ext}`, { type: blob.type });
  } catch {
    return null;
  }
}
