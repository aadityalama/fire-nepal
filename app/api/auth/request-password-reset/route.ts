import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import {
  PASSWORD_RECOVERY_GENERIC_OK,
  PASSWORD_RECOVERY_OTP_TARGET_MINUTES,
  PASSWORD_RECOVERY_REQUEST_MAX_PER_HOUR,
  PASSWORD_RECOVERY_RESEND_COOLDOWN_SEC,
  buildPasswordRecoveryRedirectTo,
  isValidRecoveryEmail,
  maskEmailForLogs,
  normalizeRecoveryEmail,
} from "@/lib/auth/password-recovery";
import { checkRateLimit } from "@/lib/api/rate-limit";
import { getSiteOriginForServerAuthRedirect } from "@/lib/public-site-url";
import { getSupabaseAnonKey, getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";

export const runtime = "nodejs";

const LOG_PREFIX = "[FIRE Nepal auth][request-password-reset]";

type Body = { email?: string };

/**
 * Starts Supabase Auth password recovery (`resetPasswordForEmail`).
 * Always returns a generic success payload for valid emails to prevent account enumeration.
 * Delivery depends on Supabase Auth custom SMTP (Resend) + the Reset password email template.
 */
export async function POST(req: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase is not configured for this host." }, { status: 503 });
  }

  const ipLimit = checkRateLimit(req, {
    windowMs: 60 * 60_000,
    max: PASSWORD_RECOVERY_REQUEST_MAX_PER_HOUR,
    keyPrefix: "pw-reset-request-ip",
  });
  if (!ipLimit.ok) {
    return NextResponse.json(
      {
        error: `Too many reset requests. Try again in ${ipLimit.retryAfterSec} seconds.`,
        retryAfterSec: ipLimit.retryAfterSec,
      },
      { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSec) } },
    );
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const email = normalizeRecoveryEmail(body.email);
  if (!isValidRecoveryEmail(email)) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }

  const emailLimit = checkRateLimit(req, {
    windowMs: PASSWORD_RECOVERY_RESEND_COOLDOWN_SEC * 1000,
    max: 1,
    keyPrefix: "pw-reset-request-email",
    bucketKey: email,
  });
  if (!emailLimit.ok) {
    // Still generic — do not reveal whether the account exists.
    return NextResponse.json({
      ok: true as const,
      message: PASSWORD_RECOVERY_GENERIC_OK,
      resendAfterSec: emailLimit.retryAfterSec,
      expiresInMinutes: PASSWORD_RECOVERY_OTP_TARGET_MINUTES,
    });
  }

  const origin = getSiteOriginForServerAuthRedirect(req);
  if (!origin.startsWith("http")) {
    console.error(LOG_PREFIX, JSON.stringify({ event: "bad_origin", origin }));
    return NextResponse.json(
      {
        error:
          "Set NEXT_PUBLIC_SITE_URL to your public https origin (e.g. https://firenepal.com) so reset links in email are valid.",
      },
      { status: 500 },
    );
  }

  const redirectTo = buildPasswordRecoveryRedirectTo(origin);

  console.info(
    LOG_PREFIX,
    JSON.stringify({
      event: "reset_request_received",
      email: maskEmailForLogs(email),
      originUsed: origin,
    }),
  );

  const supabase = createClient(getSupabaseUrl(), getSupabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  console.info(
    LOG_PREFIX,
    JSON.stringify({
      event: "supabase_reset_attempt",
      email: maskEmailForLogs(email),
      redirectToHost: (() => {
        try {
          return new URL(redirectTo).host;
        } catch {
          return "(invalid redirectTo)";
        }
      })(),
    }),
  );

  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });

  if (error) {
    const err = error as { message: string; status?: number; code?: string; name?: string };
    console.error(
      LOG_PREFIX,
      JSON.stringify({
        event: "supabase_reset_rejected",
        email: maskEmailForLogs(email),
        message: err.message,
        ...(typeof err.status === "number" ? { status: err.status } : {}),
        ...(typeof err.code === "string" && err.code.length > 0 ? { code: err.code } : {}),
        ...(typeof err.name === "string" && err.name.length > 0 ? { name: err.name } : {}),
      }),
    );
    // Enumeration protection: still return generic OK for typical Auth failures
    // (unknown user is already silent; redirect/SMTP misconfig is operator-visible via logs).
    const msg = (err.message || "").toLowerCase();
    const isConfigError =
      msg.includes("redirect") ||
      msg.includes("site url") ||
      msg.includes("not authorized") ||
      msg.includes("smtp");
    if (isConfigError) {
      return NextResponse.json(
        {
          error:
            "Password reset could not be started. Check Supabase redirect URL allowlist and Auth email / SMTP settings.",
        },
        { status: 400 },
      );
    }
  } else {
    console.info(
      LOG_PREFIX,
      JSON.stringify({
        event: "supabase_reset_accepted",
        email: maskEmailForLogs(email),
        note: "GoTrue accepted the request; delivery depends on Supabase Auth email/SMTP configuration.",
      }),
    );
  }

  return NextResponse.json({
    ok: true as const,
    message: PASSWORD_RECOVERY_GENERIC_OK,
    resendAfterSec: PASSWORD_RECOVERY_RESEND_COOLDOWN_SEC,
    expiresInMinutes: PASSWORD_RECOVERY_OTP_TARGET_MINUTES,
  });
}
