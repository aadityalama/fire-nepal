import { dataImageUrlToFile, isDataImageUrl, isHttpsImageUrl } from "@/lib/profile-avatar";

/**
 * Upload a profile photo (File or data URL) via the authenticated API.
 * Returns an https:// public storage URL.
 */
export async function uploadProfileAvatar(input: File | string): Promise<string> {
  let file: File | null = null;
  if (typeof input === "string") {
    if (isHttpsImageUrl(input)) return input.trim();
    if (!isDataImageUrl(input)) {
      throw new Error("Unsupported profile photo. Use JPG, PNG, or WEBP.");
    }
    file = await dataImageUrlToFile(input);
  } else {
    file = input;
  }
  if (!file) {
    throw new Error("Could not read the profile photo. Use an optimized JPG, PNG, or WEBP (input max 5MB).");
  }

  const body = new FormData();
  body.set("file", file);
  const res = await fetch("/api/profile/avatar", {
    method: "POST",
    credentials: "include",
    body,
  });
  const json = (await res.json().catch(() => ({}))) as { avatar_url?: string; error?: string };
  if (!res.ok || !json.avatar_url) {
    throw new Error(json.error ?? "Profile photo upload failed.");
  }
  if (!isHttpsImageUrl(json.avatar_url)) {
    throw new Error("Upload returned an invalid photo URL.");
  }
  return json.avatar_url;
}
