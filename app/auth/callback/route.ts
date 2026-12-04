import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { Database } from "@/types/supabase-database";
import { sanitizeInternalNextPath } from "@/lib/auth-redirect";
import {
  evaluateAuthCookieWrite,
  isSupabaseAuthTokenCookieName,
  shouldClearAuthCookiesOnWriteRefusal,
} from "@/lib/supabase/auth-cookie-recovery";
import { getSupabaseAnonKey, getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";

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

  const safeNext = sanitizeInternalNextPath(next, "/hub");
  return NextResponse.redirect(new URL(safeNext, url.origin));
}
