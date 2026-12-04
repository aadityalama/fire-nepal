import { createServerClient } from "@supabase/ssr";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import type { Database } from "@/types/supabase-database";
import {
  evaluateAuthCookieWrite,
  isSupabaseAuthTokenCookieName,
  listSupabaseAuthTokenCookieNames,
  shouldClearAuthCookiesOnWriteRefusal,
  shouldRecoverOversizedAuthCookies,
} from "@/lib/supabase/auth-cookie-recovery";
import { getSupabaseAnonKey, getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";

function clearAuthTokenCookies(response: NextResponse, request: NextRequest): void {
  const names = listSupabaseAuthTokenCookieNames(request.cookies.getAll().map((c) => c.name));
  for (const name of names) {
    response.cookies.set(name, "", { path: "/", maxAge: 0, sameSite: "lax" });
  }
}

/**
 * Refreshes the Supabase session and returns a response whose Set-Cookie headers
 * must be forwarded (see Next.js middleware + Supabase SSR guide).
 */
export async function updateSupabaseSession(request: NextRequest): Promise<{
  response: NextResponse;
  user: User | null;
  recoveredOversizedCookies: boolean;
}> {
  if (!isSupabaseConfigured()) {
    return { response: NextResponse.next({ request }), user: null, recoveredOversizedCookies: false };
  }

  const cookieNames = request.cookies.getAll().map((c) => c.name);
  if (shouldRecoverOversizedAuthCookies(cookieNames)) {
    // Request reached the app — clear only auth-token cookies and treat as logged out.
    // Do not loop: caller redirects to /login without re-triggering recovery repeatedly.
    const response = NextResponse.next({ request });
    clearAuthTokenCookies(response, request);
    return { response, user: null, recoveredOversizedCookies: true };
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient<Database>(getSupabaseUrl(), getSupabaseAnonKey(), {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        const existing = request.cookies.getAll().map((c) => ({ name: c.name, value: c.value }));
        const decision = evaluateAuthCookieWrite(existing, cookiesToSet);
        if (!decision.ok) {
          // Refuse oversized Set-Cookie payloads. Preserve a still-valid session
          // unless existing cookies already exceed the recovery threshold —
          // wiping mid-request was poisoning getUser and bouncing My Profile to /login.
          console.error("[auth] middleware refused oversized auth cookie write", {
            reason: decision.reason,
            authCookieCount: decision.authCookieCount,
            approxHeaderBytes: decision.approxHeaderBytes,
          });
          if (shouldClearAuthCookiesOnWriteRefusal(existing)) {
            supabaseResponse = NextResponse.next({ request });
            clearAuthTokenCookies(supabaseResponse, request);
            for (const { name } of cookiesToSet) {
              if (!isSupabaseAuthTokenCookieName(name)) continue;
              request.cookies.set(name, "");
              supabaseResponse.cookies.set(name, "", { path: "/", maxAge: 0, sameSite: "lax" });
            }
          }
          return;
        }
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });
      },
    },
  });

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error) {
    return { response: supabaseResponse, user: null, recoveredOversizedCookies: false };
  }

  return { response: supabaseResponse, user, recoveredOversizedCookies: false };
}
