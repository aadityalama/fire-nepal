/**
 * Login / auth-session performance gates (pure logic mirrors src/lib/auth-session-gate.ts).
 * Kept dependency-free so `node --test` can run without a TS loader.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const gateSrc = readFileSync(join(root, "src/lib/auth-session-gate.ts"), "utf8");
const authCtx = readFileSync(join(root, "src/contexts/ProductAuthContext.tsx"), "utf8");
const membershipCtx = readFileSync(join(root, "src/contexts/FireMembershipContext.tsx"), "utf8");
const remindersCtx = readFileSync(join(root, "src/contexts/SmartRemindersContext.tsx"), "utf8");
const loginScreen = readFileSync(join(root, "src/components/product/auth/LoginScreen.tsx"), "utf8");
const browserClient = readFileSync(join(root, "src/lib/supabase/browser-client.ts"), "utf8");

describe("auth login performance regressions", () => {
  it("exposes authReady gating helpers", () => {
    assert.match(gateSrc, /canCallProtectedUserApis/);
    assert.match(gateSrc, /isAuthSurfacePath/);
    assert.match(gateSrc, /sessionFromSignInIsReady/);
    assert.match(gateSrc, /isUnauthorizedApiError/);
  });

  it("uses cookie-based Supabase browser client (not localStorage session alone)", () => {
    assert.match(browserClient, /cookies:\s*createRememberMeAwareCookies\(\)/);
    assert.doesNotMatch(browserClient, /storage:\s*createAuthStorage\(\)/);
  });

  it("skips redundant getSession/refresh when sign-in returns a session", () => {
    assert.match(authCtx, /sessionFromSignInIsReady/);
    assert.match(authCtx, /authReady/);
  });

  it("defers finance hydrate off auth surfaces and uses idle scheduling", () => {
    assert.match(authCtx, /isAuthSurfacePath/);
    assert.match(authCtx, /requestIdleCallback|setTimeout\(runHydrate/);
  });

  it("gates membership entitlement until authReady (prevents Unauthorized on /login)", () => {
    assert.match(membershipCtx, /authReady/);
    assert.match(membershipCtx, /r\.status === 401/);
    assert.match(membershipCtx, /do not hit \/api\/membership\/entitlement/);
  });

  it("silences Unauthorized toast for reminders soft-auth misses", () => {
    assert.match(remindersCtx, /SoftUnauthorizedError/);
    assert.match(remindersCtx, /authReady/);
    assert.match(remindersCtx, /never toast/);
  });

  it("shows login form immediately and uses a single redirect owner", () => {
    assert.match(loginScreen, /startTransition/);
    assert.match(loginScreen, /redirectedRef/);
    assert.match(loginScreen, /Checking for an existing session/);
    assert.doesNotMatch(loginScreen, /Checking your session…/);
    assert.doesNotMatch(loginScreen, /router\.prefetch\(next\)/);
  });

  it("passkey login reuses hard-nav + session-ready gates when feature is present", () => {
    assert.match(authCtx, /loginWithPasskey/);
    assert.match(loginScreen, /hardNavRef/);
    assert.match(browserClient, /isPasskeysFeatureEnabled/);
  });
});

describe("auth-session-gate pure behavior", () => {
  function canCallProtectedUserApis({ loading, userId }) {
    return !loading && typeof userId === "string" && userId.length > 0;
  }
  function isAuthSurfacePath(pathname) {
    if (!pathname) return false;
    const prefixes = ["/login", "/signup", "/forgot-password", "/reset-password", "/verify-email", "/auth/"];
    return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
  }
  function sessionFromSignInIsReady(session) {
    return Boolean(session?.access_token && session.user?.id);
  }
  function isUnauthorizedApiError(status, message) {
    if (status === 401) return true;
    const lower = (message ?? "").toLowerCase();
    return lower === "unauthorized" || lower.includes("unauthorized");
  }

  it("blocks protected APIs while loading or without user", () => {
    assert.equal(canCallProtectedUserApis({ loading: true, userId: "u1" }), false);
    assert.equal(canCallProtectedUserApis({ loading: false, userId: null }), false);
    assert.equal(canCallProtectedUserApis({ loading: false, userId: "u1" }), true);
  });

  it("classifies auth surfaces and Unauthorized responses", () => {
    assert.equal(isAuthSurfacePath("/login"), true);
    assert.equal(isAuthSurfacePath("/hub"), false);
    assert.equal(sessionFromSignInIsReady({ access_token: "t", user: { id: "u" } }), true);
    assert.equal(isUnauthorizedApiError(401, "Unauthorized"), true);
  });
});
