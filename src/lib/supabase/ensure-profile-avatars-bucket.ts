import "server-only";

import {
  PROFILE_AVATAR_ALLOWED_MIME,
  PROFILE_AVATAR_BUCKET,
  PROFILE_AVATAR_MAX_BYTES,
} from "@/lib/profile-avatar";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";

/** Ensures `profile_avatars` exists (creates via Storage API when missing). */
export async function ensureProfileAvatarsBucket(): Promise<{ ok: true } | { ok: false; message: string }> {
  const admin = createSupabaseServiceRoleClient();
  if (!admin) {
    return {
      ok: false,
      message: "SUPABASE_SERVICE_ROLE_KEY is required to provision the profile avatars storage bucket.",
    };
  }

  const { data: buckets, error: listErr } = await admin.storage.listBuckets();
  if (listErr) {
    return { ok: false, message: listErr.message };
  }

  if (buckets?.some((b) => b.id === PROFILE_AVATAR_BUCKET)) {
    return { ok: true };
  }

  const { error: createErr } = await admin.storage.createBucket(PROFILE_AVATAR_BUCKET, {
    public: true,
    fileSizeLimit: PROFILE_AVATAR_MAX_BYTES,
    allowedMimeTypes: [...PROFILE_AVATAR_ALLOWED_MIME],
  });

  if (createErr) {
    const msg = createErr.message.toLowerCase();
    if (msg.includes("already exists") || msg.includes("duplicate") || msg.includes("resource already")) {
      return { ok: true };
    }
    return { ok: false, message: createErr.message };
  }

  return { ok: true };
}
