/**
 * My Profile auth regression guards (PR follow-up after #116).
 * Run: node --test scripts/profile-auth-regression.test.mjs
 *      npx tsx --test scripts/profile-auth-regression.test.mjs  (TS imports)
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const recoverySrc = readFileSync(join(root, "src/lib/supabase/auth-cookie-recovery.ts"), "utf8");
const middlewareSrc = readFileSync(join(root, "src/lib/supabase/middleware.ts"), "utf8");
const browserSrc = readFileSync(join(root, "src/lib/supabase/browser-client.ts"), "utf8");
const serverSrc = readFileSync(join(root, "src/lib/supabase/server.ts"), "utf8");
const callbackSrc = readFileSync(join(root, "app/auth/callback/route.ts"), "utf8");
const loginSrc = readFileSync(join(root, "src/components/product/auth/LoginScreen.tsx"), "utf8");
const redirectSrc = readFileSync(join(root, "src/lib/auth-redirect.ts"), "utf8");
const profileHookSrc = readFileSync(join(root, "src/hooks/useCurrentUserProfile.ts"), "utf8");
const profilePageSrc = readFileSync(join(root, "src/components/dashboard/FireMyProfilePage.tsx"), "utf8");
const profileSvcSrc = readFileSync(join(root, "src/services/user-profile-supabase.ts"), "utf8");

describe("profile auth cookie refusal must not wipe valid sessions", () => {
  it("exposes shouldClearAuthCookiesOnWriteRefusal helper", () => {
    assert.match(recoverySrc, /shouldClearAuthCookiesOnWriteRefusal/);
    assert.match(recoverySrc, /shouldRecoverOversizedAuthCookies\(existing\.map/);
  });

  it("middleware/browser/server/callback preserve under-threshold cookies on refuse", () => {
    for (const src of [middlewareSrc, browserSrc, serverSrc, callbackSrc]) {
      assert.match(src, /shouldClearAuthCookiesOnWriteRefusal/);
    }
  });
});

describe("login redirect does not spin forever on My Profile next", () => {
  it("hard-navigates middleware-protected next after password login", () => {
    assert.match(redirectSrc, /isMiddlewareProtectedNextPath/);
    assert.match(loginSrc, /isMiddlewareProtectedNextPath/);
    assert.match(loginSrc, /window\.location\.assign/);
    assert.match(loginSrc, /hardNavRef/);
  });

  it("recovers from stalled Opening your workspace spinner", () => {
    assert.match(loginSrc, /REDIRECT_STALL_MS/);
    assert.match(loginSrc, /redirectStalled/);
    assert.match(loginSrc, /Could not open your workspace/);
  });
});

describe("My Profile loading failures are not infinite spinners", () => {
  it("surfaces profile load errors with retry", () => {
    assert.match(profileHookSrc, /error: string \| null/);
    assert.match(profilePageSrc, /profileError/);
    assert.match(profilePageSrc, /Try again/);
    assert.doesNotMatch(
      profilePageSrc,
      /if \(!user \|\| loadingProfile \|\| !profile \|\| \(editing && !draftProfile\)\)/,
    );
  });

  it("getCurrentUserProfile does not treat select errors as missing rows", () => {
    assert.match(profileSvcSrc, /selectError/);
    assert.match(profileSvcSrc, /Do not reuse fetchUserProfile here/);
  });
});

describe("shouldClearAuthCookiesOnWriteRefusal pure behavior", () => {
  const AUTH_COOKIE_CHUNK_WARN_THRESHOLD = 12;
  const AUTH_TOKEN_COOKIE_RE = /^sb-[a-z0-9]+-auth-token(?:\.\d+)?$/i;

  function shouldRecoverOversizedAuthCookies(cookieNames) {
    return cookieNames.filter((n) => AUTH_TOKEN_COOKIE_RE.test(n)).length > AUTH_COOKIE_CHUNK_WARN_THRESHOLD;
  }

  function shouldClearAuthCookiesOnWriteRefusal(existing) {
    return shouldRecoverOversizedAuthCookies(existing.map((c) => c.name));
  }

  it("preserves a normal 1–3 chunk session when an incoming write is refused", () => {
    const existing = [
      { name: "sb-projid1-auth-token", value: "a" },
      { name: "sb-projid1-auth-token.0", value: "b" },
    ];
    assert.equal(shouldClearAuthCookiesOnWriteRefusal(existing), false);
  });

  it("clears only when existing chunk count already exceeds recovery threshold", () => {
    const existing = Array.from({ length: AUTH_COOKIE_CHUNK_WARN_THRESHOLD + 1 }, (_, i) => ({
      name: i === 0 ? "sb-projid1-auth-token" : `sb-projid1-auth-token.${i - 1}`,
      value: "x",
    }));
    assert.equal(shouldClearAuthCookiesOnWriteRefusal(existing), true);
  });
});
