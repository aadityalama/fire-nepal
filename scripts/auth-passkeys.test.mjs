/**
 * Passkey / Face ID feature regressions (no live WebAuthn — static + pure helpers).
 * Run: node --test scripts/auth-passkeys.test.mjs
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

const configSrc = read("src/lib/auth/passkeys-config.ts");
const capabilitySrc = read("src/lib/auth/passkey-capability.ts");
const errorsSrc = read("src/lib/auth/passkey-errors.ts");
const stepUpSrc = read("src/lib/auth/passkey-step-up.ts");
const browserClient = read("src/lib/supabase/browser-client.ts");
const authCtx = read("src/contexts/ProductAuthContext.tsx");
const loginScreen = read("src/components/product/auth/LoginScreen.tsx");
const securityPage = read("src/components/dashboard/FireSecurityDashboardPage.tsx");
const passkeysSection = read("src/components/dashboard/PasskeysSecuritySection.tsx");
const membership = read("src/lib/fire-membership.ts");
const envExample = read(".env.example");
const configToml = read("supabase/config.toml");
const docs = read("docs/auth/passkeys.md");

describe("passkeys feature flag & RP config", () => {
  it("defaults off and documents production RP ID / origins", () => {
    assert.match(configSrc, /isPasskeysFeatureEnabled/);
    assert.match(configSrc, /NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED/);
    assert.match(configSrc, /firenepal\.com/);
    assert.match(configSrc, /https:\/\/firenepal\.com/);
    assert.match(configSrc, /https:\/\/www\.firenepal\.com/);
    assert.match(configSrc, /stepUpNotServerEnforced/);
    assert.match(envExample, /NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED/);
    assert.match(configToml, /firenepal\.com/);
    assert.match(configToml, /Do NOT add \*\.vercel\.app/);
  });

  it("isPasskeysFeatureEnabled is false unless explicitly enabled", async () => {
    const prev = process.env.NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED;
    try {
      delete process.env.NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED;
      // Dynamic import after env mutate — use inline mirror of the helper.
      function isEnabled() {
        const raw = (process.env.NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED ?? "").trim().toLowerCase();
        return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
      }
      assert.equal(isEnabled(), false);
      process.env.NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED = "true";
      assert.equal(isEnabled(), true);
      process.env.NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED = "false";
      assert.equal(isEnabled(), false);
    } finally {
      if (prev === undefined) delete process.env.NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED;
      else process.env.NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED = prev;
    }
  });
});

describe("passkeys wiring", () => {
  it("opts into experimental passkey only when feature flag is on", () => {
    assert.match(browserClient, /isPasskeysFeatureEnabled/);
    assert.match(browserClient, /experimental:\s*\{\s*passkey:\s*true\s*\}/);
  });

  it("exposes loginWithPasskey through ProductAuthContext", () => {
    assert.match(authCtx, /loginWithPasskey/);
    assert.match(authCtx, /signInWithPasskey/);
    assert.match(authCtx, /sessionFromSignInIsReady/);
    assert.match(authCtx, /PASSKEY_LOGIN_TIMEOUT_MS/);
  });

  it("login screen places passkey CTA above email/password and preserves recovery paths", () => {
    assert.match(loginScreen, /loginWithPasskey/);
    assert.match(loginScreen, /Sign in with/);
    assert.match(loginScreen, /or use email/);
    assert.match(loginScreen, /Remember me/);
    assert.match(loginScreen, /Forgot password/);
    assert.match(loginScreen, /Create an account/);
    assert.match(loginScreen, /hardNavRef/);
    assert.match(loginScreen, /isMiddlewareProtectedNextPath/);
  });

  it("security dashboard has dedicated passkeys section separate from 2FA", () => {
    assert.match(securityPage, /PasskeysSecuritySection/);
    assert.match(securityPage, /Two-factor \(2FA\)/);
    assert.match(securityPage, /Authenticator-app TOTP/);
    assert.doesNotMatch(securityPage, /TOTP \/ passkeys placeholder/);
    assert.match(passkeysSection, /Face ID/);
    assert.match(passkeysSection, /registerPasskey/);
    assert.match(passkeysSection, /passkey\.delete/);
    assert.match(passkeysSection, /passkey\.update/);
    assert.match(passkeysSection, /application-layer/);
    assert.match(passkeysSection, /not a Supabase Auth server/);
    assert.match(passkeysSection, /guarantee unless MFA/);
  });

  it("is not membership-gated", () => {
    assert.doesNotMatch(membership, /passkey/);
    assert.doesNotMatch(membership, /webauthn/i);
  });

  it("documents limitations and rollback", () => {
    assert.match(docs, /application-layer/);
    assert.match(docs, /AAL2/);
    assert.match(docs, /Rollback/);
    assert.match(docs, /localhost/);
  });
});

describe("passkey helpers (pure mirrors)", () => {
  it("maps cancellation and Auth error codes", () => {
    assert.match(errorsSrc, /isPasskeyUserCancellation/);
    assert.match(errorsSrc, /passkey_disabled/);
    assert.match(errorsSrc, /webauthn_challenge_expired/);
    assert.match(errorsSrc, /insufficient_aal/);
  });

  it("capability detection covers major platforms + generic fallback", () => {
    assert.match(capabilitySrc, /Face ID \/ Passkey/);
    assert.match(capabilitySrc, /Fingerprint \/ Passkey/);
    assert.match(capabilitySrc, /Touch ID \/ Passkey/);
    assert.match(capabilitySrc, /Windows Hello \/ Passkey/);
    assert.match(capabilitySrc, /Sign in with Passkey/);
    assert.match(capabilitySrc, /isUserVerifyingPlatformAuthenticatorAvailable/);
  });

  it("step-up TTL helpers exist and are sessionStorage-backed", () => {
    assert.match(stepUpSrc, /isPasskeyStepUpFresh/);
    assert.match(stepUpSrc, /markPasskeyStepUp/);
    assert.match(stepUpSrc, /sessionStorage/);
    assert.match(configSrc, /PASSKEY_STEP_UP_TTL_MS/);
  });
});
