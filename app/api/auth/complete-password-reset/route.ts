import { NextResponse, type NextRequest } from "next/server";
import { getAuthSecret } from "@/auth/server/env";
import {
  RECOVERY_AUTHORIZATION_COOKIE,
  clearRecoveryAuthorizationCookieOptions,
  parseRecoveryAuthorizationCookie,
  recoveryAuthorizationMatchesUser,
} from "@/auth/server/recovery-authorization-cookie";
import { maskEmailForLogs } from "@/lib/auth/password-recovery";
import { sendPasswordChangedSecurityNotice } from "@/auth/server/password-reset-email";
import { checkRateLimit } from "@/lib/api/rate-limit";
import { FORM_MESSAGES } from "@/lib/ux/form-messages";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const LOG_PREFIX = "[FIRE Nepal auth][complete-password-reset]";

type Body = { password?: string; confirmPassword?: string };

/**
 * Updates the password for an authenticated recovery session via Supabase Auth `updateUser`.
 * Requires a signed recovery-authorization cookie from OTP verify or recovery email-link
 * callback — a normal logged-in session alone is not enough.
 */
export async function POST(req: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase is not configured for this host." }, { status: 503 });
  }

  const ipLimit = checkRateLimit(req, {
    windowMs: 15 * 60_000,
    max: 10,
    keyPrefix: "pw-reset-complete-ip",
  });
  if (!ipLimit.ok) {
    return NextResponse.json(
      { error: `Too many attempts. Try again in ${ipLimit.retryAfterSec} seconds.` },
      { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSec) } },
    );
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const password = typeof body.password === "string" ? body.password : "";
  const confirmPassword = typeof body.confirmPassword === "string" ? body.confirmPassword : "";

  if (password.length < 6) {
    return NextResponse.json({ error: FORM_MESSAGES.passwordTooShort }, { status: 400 });
  }
  if (password !== confirmPassword) {
    return NextResponse.json({ error: FORM_MESSAGES.passwordsMismatch }, { status: 400 });
  }

  const clearRecoveryCookie = (res: NextResponse) => {
    res.cookies.set(RECOVERY_AUTHORIZATION_COOKIE, "", clearRecoveryAuthorizationCookieOptions());
  };

  try {
    const recoveryProof = parseRecoveryAuthorizationCookie(
      req.cookies.get(RECOVERY_AUTHORIZATION_COOKIE)?.value,
      getAuthSecret(),
    );
    if (!recoveryProof) {
      console.info(LOG_PREFIX, JSON.stringify({ event: "unauthorized_no_recovery_proof" }));
      const res = NextResponse.json(
        {
          error: "Your reset session expired or is invalid. Verify your email code or open the reset link again.",
          code: "recovery_required",
        },
        { status: 401 },
      );
      clearRecoveryCookie(res);
      return res;
    }

    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      console.info(LOG_PREFIX, JSON.stringify({ event: "unauthorized_no_session" }));
      const res = NextResponse.json(
        {
          error: "Your reset session expired or is invalid. Verify your email code or open the reset link again.",
          code: "unauthorized",
        },
        { status: 401 },
      );
      clearRecoveryCookie(res);
      return res;
    }

    if (!recoveryAuthorizationMatchesUser(recoveryProof, user)) {
      console.info(
        LOG_PREFIX,
        JSON.stringify({
          event: "unauthorized_recovery_mismatch",
          email: maskEmailForLogs(user.email ?? ""),
        }),
      );
      const res = NextResponse.json(
        {
          error: "Your reset session expired or is invalid. Verify your email code or open the reset link again.",
          code: "recovery_mismatch",
        },
        { status: 401 },
      );
      clearRecoveryCookie(res);
      return res;
    }

    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      const msg = updateError.message || "Could not update password.";
      console.info(
        LOG_PREFIX,
        JSON.stringify({
          event: "update_rejected",
          email: maskEmailForLogs(user.email ?? ""),
          // Coarse reason only — never log password material.
          reason: msg.toLowerCase().includes("same") ? "same_password" : "error",
        }),
      );
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    console.info(
      LOG_PREFIX,
      JSON.stringify({
        event: "password_updated",
        email: maskEmailForLogs(user.email ?? ""),
        userId: user.id,
      }),
    );

    if (user.email) {
      try {
        await sendPasswordChangedSecurityNotice({ toEmail: user.email });
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        console.error(LOG_PREFIX, JSON.stringify({ event: "security_notice_exception", message: m.slice(0, 200) }));
      }
    }

    // Revoke this recovery session (and others on this device scope) so the user must sign in with the new password.
    // MFA / passkey enrollment is unchanged — we only clear sessions after a verified password update.
    try {
      await supabase.auth.signOut({ scope: "global" });
    } catch {
      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch {
        /* ignore */
      }
    }

    const res = NextResponse.json({
      ok: true as const,
      message: "Password reset successful. Sign in with your new password.",
    });
    clearRecoveryCookie(res);
    return res;
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not update password.";
    console.error(LOG_PREFIX, JSON.stringify({ event: "complete_exception", message: message.slice(0, 200) }));
    return NextResponse.json({ error: "Could not update password. Please try again." }, { status: 500 });
  }
}
