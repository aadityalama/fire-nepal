import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { Database } from "@/types/supabase-database";
import { sendAdminNewUserEmail } from "@/lib/admin-notifications";
import { sanitizeInternalNextPath } from "@/lib/auth-redirect";
import {
  evaluateAuthCookieWrite,
  isSupabaseAuthTokenCookieName,
  shouldClearAuthCookiesOnWriteRefusal,
} from "@/lib/supabase/auth-cookie-recovery";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";
import { getSupabaseAnonKey, getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const url = new URL(request.url);
  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(new URL("/login", url.origin));
  }

  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next") ?? "/hub";

  if (!code) {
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

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(new URL("/login?error=auth_exchange", url.origin));
  }

  // After email confirmation, immediately release pending outbox rows (welcome + any deferred admin).
  // processExistingOnly: never create historical emails for ordinary login / existing IDs.
  // Uses THIS request's origin so Preview verification releases Preview-deployed outbox code.
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user?.id && user.email && user.email_confirmed_at) {
      const service = createSupabaseServiceRoleClient();
      if (service) {
        const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
        const name =
          (typeof meta.name === "string" && meta.name.trim()) ||
          (typeof meta.full_name === "string" && meta.full_name.trim()) ||
          "";
        console.info(
          "[auth] callback releasing registration outbox",
          JSON.stringify({
            userId: user.id,
            origin: url.origin,
            vercelEnv: process.env.VERCEL_ENV ?? "local",
          }),
        );
        // Await release so verification links do not depend on after()/cron.
        await sendAdminNewUserEmail({
          name,
          email: user.email!,
          userId: user.id,
          registeredAtIso: user.created_at ?? new Date().toISOString(),
          admin: service,
          authUser: user,
          includeWelcome: true,
          processExistingOnly: true,
          skipIdWait: true,
        });
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[auth] callback registration notify skipped:", msg.slice(0, 300));
  }

  const safeNext = sanitizeInternalNextPath(next, "/hub");
  return NextResponse.redirect(new URL(safeNext, url.origin));
}
