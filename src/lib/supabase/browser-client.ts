import { createBrowserClient } from "@supabase/ssr";
import { parse, serialize } from "cookie";
import type { Database } from "@/types/supabase-database";
import {
  evaluateAuthCookieWrite,
  isSupabaseAuthTokenCookieName,
  markAuthCookieWriteRejected,
  shouldClearAuthCookiesOnWriteRefusal,
  type AuthCookiePair,
} from "@/lib/supabase/auth-cookie-recovery";
import { isPasskeysFeatureEnabled } from "@/lib/auth/passkeys-config";
import { getSupabaseAnonKey, getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";

let browserClient: ReturnType<typeof createBrowserClient<Database>> | null = null;
let authShouldPersist = true;
let clientPersistMode: boolean | null = null;

const AUTH_PERSISTENCE_KEY = "fire-nepal-supabase-remember-me";

/** Align with legacy remember-me window (30 days). SSR default is 400d when Remember Me is on. */
const REMEMBER_ME_MAX_AGE_SEC = 60 * 60 * 24 * 30;

function resolvePersistentPreference(): boolean {
  if (typeof window === "undefined") return true;
  const local = window.localStorage.getItem(AUTH_PERSISTENCE_KEY);
  if (local === "true") return true;
  if (local === "false") return false;
  const session = window.sessionStorage.getItem(AUTH_PERSISTENCE_KEY);
  if (session === "false") return false;
  return true;
}

export function setSupabaseAuthRememberMe(rememberMe: boolean): void {
  authShouldPersist = rememberMe;
  if (typeof window === "undefined") return;
  try {
    if (rememberMe) {
      window.localStorage.setItem(AUTH_PERSISTENCE_KEY, "true");
      window.sessionStorage.removeItem(AUTH_PERSISTENCE_KEY);
    } else {
      window.localStorage.removeItem(AUTH_PERSISTENCE_KEY);
      window.sessionStorage.setItem(AUTH_PERSISTENCE_KEY, "false");
    }
  } catch {
    /* storage can be unavailable in private browsing */
  }
  // Recreate client so the next login writes cookies with the chosen lifetime.
  if (clientPersistMode !== null && clientPersistMode !== rememberMe) {
    browserClient = null;
    clientPersistMode = null;
  }
}

export function getSupabaseAuthRememberMe(): boolean {
  authShouldPersist = resolvePersistentPreference();
  return authShouldPersist;
}

function readAllBrowserCookies(): AuthCookiePair[] {
  if (typeof document === "undefined") return [];
  const parsed = parse(document.cookie);
  return Object.keys(parsed).map((name) => ({ name, value: parsed[name] ?? "" }));
}

function clearAuthTokenCookiesViaDocument(existing: AuthCookiePair[]): void {
  for (const { name } of existing) {
    if (!isSupabaseAuthTokenCookieName(name)) continue;
    document.cookie = serialize(name, "", { path: "/", maxAge: 0, sameSite: "lax" });
  }
}

function createRememberMeAwareCookies() {
  return {
    getAll() {
      return readAllBrowserCookies();
    },
    setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
      if (typeof document === "undefined") return;
      const existing = readAllBrowserCookies();
      const decision = evaluateAuthCookieWrite(existing, cookiesToSet);
      if (!decision.ok) {
        // Never persist an oversized auth Cookie header. Only wipe existing
        // cookies when they already exceed the recovery threshold — otherwise
        // keep the working session so middleware-protected pages (e.g. My Profile)
        // still see cookies while in-memory auth remains.
        markAuthCookieWriteRejected();
        console.error("[auth] refused oversized auth cookie write", {
          reason: decision.reason,
          authCookieCount: decision.authCookieCount,
          approxHeaderBytes: decision.approxHeaderBytes,
        });
        if (shouldClearAuthCookiesOnWriteRefusal(existing)) {
          clearAuthTokenCookiesViaDocument(existing);
          for (const { name, value } of cookiesToSet) {
            if (!isSupabaseAuthTokenCookieName(name)) continue;
            if (!value) continue;
            document.cookie = serialize(name, "", { path: "/", maxAge: 0, sameSite: "lax" });
          }
        }
        return;
      }
      for (const { name, value, options } of cookiesToSet) {
        const next: Record<string, unknown> = { ...(options ?? {}) };
        const clearing = !value || next.maxAge === 0;
        if (!clearing) {
          if (authShouldPersist) {
            next.maxAge = typeof next.maxAge === "number" ? next.maxAge : REMEMBER_ME_MAX_AGE_SEC;
          } else {
            // Session cookie: drop maxAge so the browser discards it on exit.
            delete next.maxAge;
          }
        }
        document.cookie = serialize(name, value, next as Parameters<typeof serialize>[2]);
      }
    },
  };
}

/** Singleton browser client (Auth + Realtime + Postgres). */
export function getSupabaseBrowserClient() {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY).");
  }
  authShouldPersist = resolvePersistentPreference();
  if (!browserClient) {
    clientPersistMode = authShouldPersist;
    browserClient = createBrowserClient<Database>(getSupabaseUrl(), getSupabaseAnonKey(), {
      cookies: createRememberMeAwareCookies(),
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: true,
        persistSession: true,
        // Official Supabase Auth passkeys (beta). Gated by NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED.
        ...(isPasskeysFeatureEnabled() ? { experimental: { passkey: true } } : {}),
      },
    });
  }
  return browserClient;
}
