import { NextResponse } from "next/server";
import {
  detectRegistrationMethod,
  isEligibleForRegistrationEnqueue,
  scheduleAdminNotification,
} from "@/lib/admin-new-user-email/outbox";
import { sendAdminNewUserEmail } from "@/lib/admin-notifications";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Body = { userId?: string };

const LOG_PREFIX = "[FIRE Nepal registration-notify]";

/**
 * Called after Supabase signUp (and auth callback verification) so emails never block registration.
 * Enqueues independent admin_new_member + user_welcome outbox rows.
 * Delivery waits for FIRE Nepal ID; welcome also waits for verified email.
 */
export async function POST(req: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const userId = typeof body.userId === "string" ? body.userId.trim() : "";
  if (!userId || !UUID_RE.test(userId)) {
    return NextResponse.json({ error: "Invalid userId." }, { status: 400 });
  }

  const admin = createSupabaseServiceRoleClient();
  if (!admin) {
    return NextResponse.json({ error: "Server misconfigured." }, { status: 503 });
  }

  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error || !data?.user) {
    return NextResponse.json({ error: "User not found." }, { status: 404 });
  }

  const u = data.user;
  const email = (u.email ?? "").trim().toLowerCase();
  if (!email) {
    return NextResponse.json({ error: "User has no email." }, { status: 400 });
  }

  // Prevent historical backfill while allowing delayed FIRE Nepal ID within enqueue window.
  if (!isEligibleForRegistrationEnqueue(u.created_at)) {
    console.info(
      LOG_PREFIX,
      JSON.stringify({ event: "skip_new_user", reason: "user_outside_enqueue_window", userId: u.id }),
    );
    return NextResponse.json({ ok: true, skipped: true, reason: "not_recent" });
  }

  // Supabase may return an existing user on repeated signUp (empty identities) — do not notify.
  const identities = Array.isArray(u.identities) ? u.identities : null;
  if (identities && identities.length === 0) {
    console.info(
      LOG_PREFIX,
      JSON.stringify({ event: "skip_new_user", reason: "existing_user_signup_attempt", userId: u.id }),
    );
    return NextResponse.json({ ok: true, skipped: true, reason: "existing_user" });
  }

  const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
  const metaName =
    (typeof meta.name === "string" && meta.name.trim()) ||
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    "";

  const { data: profileRow } = await admin
    .from("user_profiles")
    .select("full_name, fire_nepal_id")
    .eq("id", u.id)
    .maybeSingle();

  const name = profileRow?.full_name?.trim() || metaName || "";
  const registeredAtIso = u.created_at ?? new Date().toISOString();
  const registrationMethod = detectRegistrationMethod(u);

  console.info(
    LOG_PREFIX,
    JSON.stringify({
      event: "registration_notify_queued",
      userId: u.id,
      hasFireNepalId: Boolean(profileRow?.fire_nepal_id?.trim()),
      emailVerified: Boolean(u.email_confirmed_at),
    }),
  );

  scheduleAdminNotification(async () => {
    await sendAdminNewUserEmail({
      name,
      email,
      userId: u.id,
      registeredAtIso,
      admin,
      authUser: u,
      registrationMethod,
      includeWelcome: true,
    });
  });

  return NextResponse.json({ ok: true });
}
