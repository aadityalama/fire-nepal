import { NextResponse } from "next/server";
import { getRegistrationDeliveryDiagnostics } from "@/lib/admin-new-user-email/env";
import { detectRegistrationMethod } from "@/lib/admin-new-user-email/outbox";
import { sendAdminNewUserEmail } from "@/lib/admin-notifications";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const runtime = "nodejs";
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Body = { userId?: string; reason?: string };

const LOG_PREFIX = "[FIRE Nepal registration-notify]";

/**
 * Called after Supabase signUp (and OTP / email verification).
 * Awaits durable outbox enqueue + immediate delivery so automatic registration
 * does not depend on after()/cron surviving the request.
 *
 * reason=email_verified → process existing outbox only (never invent historical emails on login).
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

  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const processExistingOnly = reason === "email_verified";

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

  // Supabase may return an existing user on repeated signUp (empty identities) — do not notify.
  // Skip this gate for email_verified releases of already-enqueued outbox rows.
  const identities = Array.isArray(u.identities) ? u.identities : null;
  if (!processExistingOnly && identities && identities.length === 0) {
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
  const diagnostics = getRegistrationDeliveryDiagnostics();

  console.info(
    LOG_PREFIX,
    JSON.stringify({
      event: "registration_notify_start",
      userId: u.id,
      hasFireNepalId: Boolean(profileRow?.fire_nepal_id?.trim()),
      emailVerified: Boolean(u.email_confirmed_at),
      mode: "immediate_await",
      reason: reason || "signup",
      processExistingOnly,
      delivery: diagnostics,
    }),
  );

  // Await durable enqueue + delivery. Client signup/verify already fire-and-forget this API,
  // so awaiting here does not block the registration UX and removes after()/cron dependency.
  const result = await sendAdminNewUserEmail({
    name,
    email,
    userId: u.id,
    registeredAtIso,
    admin,
    authUser: u,
    registrationMethod,
    includeWelcome: true,
    processExistingOnly,
    // Post-verify: skip the FIRE Nepal ID wait loop — ID already exists for release.
    skipIdWait: processExistingOnly,
  });

  console.info(
    LOG_PREFIX,
    JSON.stringify({
      event: "registration_notify_complete",
      userId: u.id,
      reason: reason || "signup",
      processExistingOnly,
      adminReason: result.reason ?? (result.ok ? "ok" : "failed"),
      welcomeReason: result.welcome?.reason ?? (result.welcome?.ok ? "ok" : null),
    }),
  );

  return NextResponse.json({
    ok: true,
    mode: "immediate_await",
    reason: reason || "signup",
    processExistingOnly,
    delivery: diagnostics,
    admin: {
      ok: result.ok,
      skipped: result.skipped ?? false,
      reason: result.reason ?? null,
    },
    welcome: result.welcome
      ? {
          ok: result.welcome.ok,
          skipped: result.welcome.skipped ?? false,
          reason: result.welcome.reason ?? null,
        }
      : null,
  });
}
