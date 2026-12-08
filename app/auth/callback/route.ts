import { createServerClient } from "@supabase/ssr";
import type { EmailOtpType } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { Database } from "@/types/supabase-database";
import { getAuthSecret } from "@/auth/server/env";
import {
  RECOVERY_AUTHORIZATION_COOKIE,
  buildRecoveryAuthorizationCookie,
  recoveryAuthorizationCookieOptions,
} from "@/auth/server/recovery-authorization-cookie";
import { sendAdminNewUserEmail } from "@/lib/admin-notifications";
import { sanitizeInternalNextPath } from "@/lib/auth-redirect";
import { PASSWORD_RECOVERY_SET_PATH } from "@/lib/auth/password-recovery";
import {
  evaluateAuthCookieWrite,
  isSupabaseAuthTokenCookieName,
  shouldClearAuthCookiesOnWriteRefusal,
} from "@/lib/supabase/auth-cookie-recovery";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";
import { getSupabaseAnonKey, getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";

export const runtime = "nodejs";
export const maxDuration = 60;

const EMAIL_OTP_TYPES = new Set<string>([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

export async function GET(request: Request) {
  const url = new URL(request.url);
  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(new URL("/login", url.origin));
  }

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const typeRaw = url.searchParams.get("type");
  // Recovery email links should land on the set-password UI (never an open redirect).
  const nextRaw = url.searchParams.get("next");
  const next =
    typeRaw === "recovery" && (!nextRaw || nextRaw === "/hub")
      ? PASSWORD_RECOVERY_SET_PATH
      : (nextRaw ?? "/hub");

  if (!code && !(tokenHash && typeRaw)) {
    return NextResponse.redirect(new URL("/login?error=missing_code", url.origin));
  }

  const cookieStore = await cookies();
  const supabase = createServerClient<Database>(getSupabaseUrl(), getSupabaseAnonKey(), {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        const existing = cookieStore.getAll().map((c) => ({ name: c.name, value: c.value }));
        const decision = evaluateAuthCookieWrite(existing, cookiesToSet);
        if (!decision.ok) {
          console.error("[auth] callback refused oversized auth cookie write", {
            reason: decision.reason,
            authCookieCount: decision.authCookieCount,
            approxHeaderBytes: decision.approxHeaderBytes,
          });
          if (shouldClearAuthCookiesOnWriteRefusal(existing)) {
            for (const { name } of existing) {
              if (!isSupabaseAuthTokenCookieName(name)) continue;
              cookieStore.set(name, "", { path: "/", maxAge: 0, sameSite: "lax" });
            }
            for (const { name } of cookiesToSet) {
              if (!isSupabaseAuthTokenCookieName(name)) continue;
              cookieStore.set(name, "", { path: "/", maxAge: 0, sameSite: "lax" });
            }
          }
          return;
        }
        cookiesToSet.forEach(({ name, value, options }) => {
          cookieStore.set(name, value, options);
        });
      },
    },
  });

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(new URL("/login?error=auth_exchange", url.origin));
    }
  } else if (tokenHash && typeRaw && EMAIL_OTP_TYPES.has(typeRaw)) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: typeRaw as EmailOtpType,
    });
    if (error) {
      return NextResponse.redirect(new URL("/login?error=auth_otp", url.origin));
    }
  } else {
    return NextResponse.redirect(new URL("/login?error=missing_code", url.origin));
  }

  // After email confirmation, immediately release pending outbox rows (welcome + any deferred admin).
  // processExistingOnly: never create historical emails for ordinary login / existing IDs.
  // Ignores next_retry_at — verification must not wait for the 6h cron window.
  try {
    const {
      data: { user: sessionUser },
    } = await supabase.auth.getUser();
    const service = createSupabaseServiceRoleClient();
    const userId = sessionUser?.id;
    if (userId && service) {
      // Authoritative confirmation timestamp from Auth Admin API.
      let authUser = sessionUser;
      try {
        const { data } = await service.auth.admin.getUserById(userId);
        if (data?.user) authUser = data.user;
      } catch {
        /* keep session user */
      }

      if (authUser?.email && authUser.email_confirmed_at) {
        const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
        const name =
          (typeof meta.name === "string" && meta.name.trim()) ||
          (typeof meta.full_name === "string" && meta.full_name.trim()) ||
          "";
        console.info(
          "[auth] callback releasing registration outbox",
          JSON.stringify({
            userId: authUser.id,
            origin: url.origin,
            vercelEnv: process.env.VERCEL_ENV ?? "local",
            emailConfirmedAt: authUser.email_confirmed_at,
            via: code ? "code" : "token_hash",
          }),
        );
        await sendAdminNewUserEmail({
          name,
          email: authUser.email,
          userId: authUser.id,
          registeredAtIso: authUser.created_at ?? new Date().toISOString(),
          admin: service,
          authUser,
          includeWelcome: true,
          processExistingOnly: true,
          skipIdWait: true,
        });
      } else {
        console.info(
          "[auth] callback skip registration outbox: email not confirmed yet",
          JSON.stringify({ userId, hasConfirmedAt: Boolean(authUser?.email_confirmed_at) }),
        );
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[auth] callback registration notify skipped:", msg.slice(0, 300));
  }

  // `/reset-password` is normally blocked by sanitizeInternalNextPath (auth-loop guard).
  // Allow only the known recovery set-password destination after a verified callback.
  const normalizedNext = next.trim();
  const isRecoverySetPassword =
    normalizedNext === PASSWORD_RECOVERY_SET_PATH ||
    normalizedNext.startsWith("/reset-password?mode=set") ||
    (typeRaw === "recovery" && normalizedNext.startsWith("/reset-password"));
  const safeNext = isRecoverySetPassword
    ? PASSWORD_RECOVERY_SET_PATH
    : sanitizeInternalNextPath(next, "/hub");

  const redirectResponse = NextResponse.redirect(new URL(safeNext, url.origin));

  // Mint recovery-authorization proof only for genuine recovery destinations.
  // A normal login/signup callback must not unlock password completion.
  if (isRecoverySetPassword) {
    try {
      const {
        data: { user: recoveryUser },
      } = await supabase.auth.getUser();
      if (recoveryUser?.id && recoveryUser.email) {
        const { cookieValue, expMs } = buildRecoveryAuthorizationCookie({
          secret: getAuthSecret(),
          userId: recoveryUser.id,
          email: recoveryUser.email,
        });
        redirectResponse.cookies.set(
          RECOVERY_AUTHORIZATION_COOKIE,
          cookieValue,
          recoveryAuthorizationCookieOptions(expMs),
        );
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[auth] callback recovery authorization cookie skipped:", msg.slice(0, 200));
    }
  }

  return redirectResponse;
}
