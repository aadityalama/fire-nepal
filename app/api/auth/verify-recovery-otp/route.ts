import { NextResponse, type NextRequest } from "next/server";
import { getAuthSecret } from "@/auth/server/env";
import {
  RECOVERY_AUTHORIZATION_COOKIE,
  buildRecoveryAuthorizationCookie,
  recoveryAuthorizationCookieOptions,
} from "@/auth/server/recovery-authorization-cookie";
import {
  PASSWORD_RECOVERY_VERIFY_MAX_PER_WINDOW,
  PASSWORD_RECOVERY_VERIFY_WINDOW_MS,
  isValidRecoveryEmail,
  maskEmailForLogs,
  normalizeRecoveryEmail,
} from "@/lib/auth/password-recovery";
import { checkRateLimit } from "@/lib/api/rate-limit";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const LOG_PREFIX = "[FIRE Nepal auth][verify-recovery-otp]";

type Body = { email?: string; code?: string; token?: string };

/**
 * Verifies a Supabase Auth recovery OTP (`type: recovery`) and establishes a recovery session.
 * Does not accept custom OTPs — only GoTrue recovery tokens.
 */
export async function POST(req: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase is not configured for this host." }, { status: 503 });
  }

  const ipLimit = checkRateLimit(req, {
    windowMs: PASSWORD_RECOVERY_VERIFY_WINDOW_MS,
    max: 20,
    keyPrefix: "pw-reset-verify-ip",
  });
  if (!ipLimit.ok) {
    return NextResponse.json(
      { error: `Too many verification attempts. Try again in ${ipLimit.retryAfterSec} seconds.` },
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
  const codeRaw = typeof body.code === "string" ? body.code : typeof body.token === "string" ? body.token : "";
  const code = codeRaw.replace(/\D/g, "").slice(0, 8);

  if (!isValidRecoveryEmail(email)) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (code.length < 6) {
    return NextResponse.json({ error: "Enter the 6-digit verification code from your email." }, { status: 400 });
  }

  const emailLimit = checkRateLimit(req, {
    windowMs: PASSWORD_RECOVERY_VERIFY_WINDOW_MS,
    max: PASSWORD_RECOVERY_VERIFY_MAX_PER_WINDOW,
    keyPrefix: "pw-reset-verify-email",
    bucketKey: email,
  });
  if (!emailLimit.ok) {
    return NextResponse.json(
      {
        error: `Too many invalid attempts for this email. Try again in ${emailLimit.retryAfterSec} seconds, or request a new code.`,
        code: "rate_limited",
        retryAfterSec: emailLimit.retryAfterSec,
      },
      { status: 429, headers: { "Retry-After": String(emailLimit.retryAfterSec) } },
    );
  }

  console.info(
    LOG_PREFIX,
    JSON.stringify({
      event: "verify_attempt",
      email: maskEmailForLogs(email),
      // Never log the OTP / token.
    }),
  );

  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.auth.verifyOtp({
      email,
      token: code,
      type: "recovery",
    });

    if (error) {
      const msg = (error.message || "").toLowerCase();
      console.info(
        LOG_PREFIX,
        JSON.stringify({
          event: "verify_rejected",
          email: maskEmailForLogs(email),
          // Log only coarse classification — not the token or full provider dump.
          reason:
            msg.includes("expired") ? "expired" : msg.includes("invalid") || msg.includes("otp") ? "invalid" : "error",
        }),
      );

      if (msg.includes("expired")) {
        return NextResponse.json(
          { error: "This verification code has expired. Request a new code.", code: "expired" },
          { status: 400 },
        );
      }
      if (msg.includes("used") || msg.includes("already")) {
        return NextResponse.json(
          { error: "This verification code was already used. Request a new code.", code: "used" },
          { status: 400 },
        );
      }
      return NextResponse.json(
        { error: "Invalid or expired verification code. Check the digits and try again.", code: "invalid" },
        { status: 400 },
      );
    }

    if (!data.user) {
      return NextResponse.json({ error: "Verification failed. Request a new code." }, { status: 400 });
    }

    console.info(
      LOG_PREFIX,
      JSON.stringify({
        event: "verify_ok",
        email: maskEmailForLogs(email),
        userId: data.user.id,
      }),
    );

    const res = NextResponse.json({
      ok: true as const,
      email,
      userId: data.user.id,
    });
    const { cookieValue, expMs } = buildRecoveryAuthorizationCookie({
      secret: getAuthSecret(),
      userId: data.user.id,
      email: data.user.email || email,
    });
    res.cookies.set(RECOVERY_AUTHORIZATION_COOKIE, cookieValue, recoveryAuthorizationCookieOptions(expMs));
    return res;
  } catch (e) {
    const message = e instanceof Error ? e.message : "Verification failed.";
    console.error(LOG_PREFIX, JSON.stringify({ event: "verify_exception", message: message.slice(0, 200) }));
    return NextResponse.json({ error: "Could not verify the code. Please try again." }, { status: 500 });
  }
}
