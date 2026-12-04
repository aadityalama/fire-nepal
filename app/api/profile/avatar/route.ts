import { NextResponse } from "next/server";
import {
  PROFILE_AVATAR_BUCKET,
  PROFILE_AVATAR_OUTPUT_MIME,
  profileAvatarObjectPath,
} from "@/lib/profile-avatar";
import { validateAndOptimizeProfileAvatarUpload } from "@/lib/profile-avatar-optimize-server";
import { getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";
import { ensureProfileAvatarsBucket } from "@/lib/supabase/ensure-profile-avatars-bucket";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function POST(req: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();
  if (userErr || !user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await req.formData().catch(() => null);
  if (!form) {
    return NextResponse.json({ error: "Invalid form data." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "file is required." }, { status: 400 });
  }

  const raw = Buffer.from(await file.arrayBuffer());
  const validated = await validateAndOptimizeProfileAvatarUpload(raw, file.type || "");
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: validated.status });
  }

  const ensured = await ensureProfileAvatarsBucket();
  if (!ensured.ok) {
    return NextResponse.json({ error: ensured.message }, { status: 503 });
  }

  const admin = createSupabaseServiceRoleClient();
  if (!admin) {
    return NextResponse.json({ error: "Service role is not configured." }, { status: 503 });
  }

  // Always store optimized WebP under a stable object key.
  const path = profileAvatarObjectPath(user.id, "webp");
  const { error: uploadErr } = await admin.storage.from(PROFILE_AVATAR_BUCKET).upload(path, validated.avatar.bytes, {
    contentType: PROFILE_AVATAR_OUTPUT_MIME,
    upsert: true,
  });
  if (uploadErr) {
    return NextResponse.json({ error: uploadErr.message }, { status: 500 });
  }

  const publicUrl = `${getSupabaseUrl()}/storage/v1/object/public/${PROFILE_AVATAR_BUCKET}/${path}`;

  const { error: profileErr } = await admin.from("user_profiles").upsert(
    {
      id: user.id,
      avatar_url: publicUrl,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" },
  );
  if (profileErr) {
    return NextResponse.json({ error: profileErr.message }, { status: 500 });
  }

  return NextResponse.json({
    avatar_url: publicUrl,
    bytes: validated.avatar.size,
    width: validated.avatar.width,
    height: validated.avatar.height,
  });
}
