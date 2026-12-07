import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import {
  getPreviewRecoveryReadiness,
  isolatePreviewRecoveryFromCron,
  loadPreviewRecoveryOutbox,
  PREVIEW_RECOVERY_FN240,
  summarizeChannel,
} from "@/lib/admin-new-user-email/preview-recovery-fn240";
import { detectRegistrationMethod } from "@/lib/admin-new-user-email/outbox";
import { sendAdminNewUserEmail } from "@/lib/admin-notifications";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/supabase-database";

export const runtime = "nodejs";
export const maxDuration = 60;

const LOG_PREFIX = "[FIRE Nepal preview-recovery-fn240]";

/**
 * TEMPORARY Preview-only recovery endpoint for FN-2026-000240.
 * DELETE before Production merge of PR #125.
 */

function denyProduction() {
  return NextResponse.json(
    { ok: false, error: "preview_recovery_disabled_in_production" },
    { status: 404 },
  );
}

type GateOk = {
  ok: true;
  user: User;
  admin: SupabaseClient<Database>;
  profile: { fire_nepal_id: string | null; full_name: string | null } | null;
  readiness: ReturnType<typeof getPreviewRecoveryReadiness>;
};

type GateErr = { ok: false; response: NextResponse };

async function requireAuthorizedPreviewSession(): Promise<GateOk | GateErr> {
  const readiness = getPreviewRecoveryReadiness();
  if (!readiness.allowedRuntime) {
    return { ok: false, response: denyProduction() };
  }
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "supabase_not_configured" }, { status: 503 }),
    };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();
  if (userErr || !user?.id) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: "unauthorized",
          loginPath: `/login?next=${encodeURIComponent(PREVIEW_RECOVERY_FN240.path)}`,
        },
        { status: 401 },
      ),
    };
  }

  if (user.id !== PREVIEW_RECOVERY_FN240.userId) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: "forbidden_not_target_test_account",
          message: "Sign in as the FN-2026-000240 test account to use this page.",
        },
        { status: 403 },
      ),
    };
  }

  const admin = createSupabaseServiceRoleClient();
  if (!admin) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 }),
    };
  }

  const { data: profile } = await admin
    .from("user_profiles")
    .select("fire_nepal_id, full_name")
    .eq("id", PREVIEW_RECOVERY_FN240.userId)
    .maybeSingle();

  if ((profile?.fire_nepal_id ?? "").trim() !== PREVIEW_RECOVERY_FN240.fireNepalId) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "fire_nepal_id_mismatch" }, { status: 403 }),
    };
  }

  return { ok: true, user, admin, profile, readiness };
}

export async function GET() {
  const gate = await requireAuthorizedPreviewSession();
  if (!gate.ok) return gate.response;

  let outbox: Awaited<ReturnType<typeof loadPreviewRecoveryOutbox>> = [];
  try {
    outbox = await loadPreviewRecoveryOutbox(gate.admin);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: "outbox_load_failed", message: msg.slice(0, 200) }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    temporary: true,
    removeBeforeProductionMerge: true,
    ...gate.readiness,
    outbox: {
      admin: summarizeChannel(outbox, "admin_new_member"),
      welcome: summarizeChannel(outbox, "user_welcome"),
      rows: outbox,
    },
  });
}

export async function POST() {
  const gate = await requireAuthorizedPreviewSession();
  if (!gate.ok) return gate.response;

  if (!gate.readiness.readyToDispatch) {
    return NextResponse.json(
      {
        ok: false,
        error: "not_ready_to_dispatch",
        message: "Test email env vars / Resend key not ready for Preview test delivery.",
        delivery: gate.readiness.delivery,
      },
      { status: 409 },
    );
  }

  const email = (gate.user.email ?? "").trim().toLowerCase();
  if (!email.includes("@")) {
    return NextResponse.json({ ok: false, error: "missing_user_email" }, { status: 400 });
  }

  try {
    // Isolate pending/failed rows from Production cron before any reopen/send.
    const hold = await isolatePreviewRecoveryFromCron(gate.admin);
    console.info(
      LOG_PREFIX,
      JSON.stringify({
        event: "cron_hold_applied",
        userId: PREVIEW_RECOVERY_FN240.userId,
        held: hold.held,
      }),
    );

    const result = await sendAdminNewUserEmail({
      name: gate.profile?.full_name?.trim() || "",
      email,
      userId: PREVIEW_RECOVERY_FN240.userId,
      registeredAtIso: gate.user.created_at ?? new Date().toISOString(),
      admin: gate.admin,
      authUser: gate.user,
      registrationMethod: detectRegistrationMethod(gate.user),
      includeWelcome: true,
      processExistingOnly: true,
      skipIdWait: true,
    });

    const outbox = await loadPreviewRecoveryOutbox(gate.admin);
    const adminChannel = summarizeChannel(outbox, "admin_new_member");
    const welcomeChannel = summarizeChannel(outbox, "user_welcome");

    console.info(
      LOG_PREFIX,
      JSON.stringify({
        event: "preview_recovery_dispatch_complete",
        userId: PREVIEW_RECOVERY_FN240.userId,
        adminAccepted: adminChannel.acceptedByResend,
        welcomeAccepted: welcomeChannel.acceptedByResend,
        adminResendId: adminChannel.resendId,
        welcomeResendId: welcomeChannel.resendId,
      }),
    );

    return NextResponse.json({
      ok: adminChannel.acceptedByResend && welcomeChannel.acceptedByResend,
      temporary: true,
      removeBeforeProductionMerge: true,
      cronHoldApplied: true,
      notify: {
        adminReason: result.reason ?? null,
        welcomeReason: result.welcome?.reason ?? null,
      },
      delivery: gate.readiness.delivery,
      admin: adminChannel,
      welcome: welcomeChannel,
      note:
        "Outbox sent + non-mock resend_id = Resend provider acceptance. Confirm inbox 'delivered' in Resend dashboard.",
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(LOG_PREFIX, "dispatch failed:", msg.slice(0, 400));
    return NextResponse.json({ ok: false, error: "dispatch_failed", message: msg.slice(0, 300) }, { status: 500 });
  }
}
