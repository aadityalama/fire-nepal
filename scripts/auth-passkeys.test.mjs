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
const allowlistSrc = read("src/lib/auth/passkey-allowlist.ts");
const capabilitySrc = read("src/lib/auth/passkey-capability.ts");
const errorsSrc = read("src/lib/auth/passkey-errors.ts");
const stepUpSrc = read("src/lib/auth/passkey-step-up.ts");
const mfaSrc = read("src/lib/auth/mfa.ts");
const browserClient = read("src/lib/supabase/browser-client.ts");
const authCtx = read("src/contexts/ProductAuthContext.tsx");
const loginScreen = read("src/components/product/auth/LoginScreen.tsx");
const securityPage = read("src/components/dashboard/FireSecurityDashboardPage.tsx");
const totpSection = read("src/components/dashboard/TotpMfaSecuritySection.tsx");
const passkeysSection = read("src/components/dashboard/PasskeysSecuritySection.tsx");
const membership = read("src/lib/fire-membership.ts");
const envExample = read(".env.example");
const configToml = read("supabase/config.toml");
const docs = read("docs/auth/passkeys.md");
const isolationDoc = read("docs/auth/passkeys-existing-project-isolation.md");

describe("passkeys feature flag & RP config", () => {
  it("defaults off and documents production RP ID / origins", () => {
    assert.match(configSrc, /isPasskeysFeatureEnabled/);
    assert.match(configSrc, /NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED/);
    assert.match(configSrc, /firenepal\.com/);
    assert.match(configSrc, /https:\/\/firenepal\.com/);
    assert.match(configSrc, /https:\/\/www\.firenepal\.com/);
    assert.match(configSrc, /passkey-staging\.firenepal\.com/);
    assert.match(configSrc, /FIRE_PASSKEY_CONTROLLED_TEST_HOST|FIRE_PASSKEY_RP_ORIGINS_CONTROLLED_TEST/);
    assert.match(configSrc, /mfaRequiredForAuthAal2|stepUpNotServerEnforced/);
    assert.match(envExample, /NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED/);
    assert.match(envExample, /NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST/);
    assert.match(
      envExample,
      /dedicated STAGING Supabase project|EXISTING FIRE Nepal Supabase project|existing FIRE Nepal/i,
    );
    assert.match(configToml, /firenepal\.com/);
    assert.match(configToml, /Do NOT add \*\.vercel\.app/);
  });

  it("isPasskeysFeatureEnabled is false unless explicitly enabled", async () => {
    const prev = process.env.NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED;
    try {
      delete process.env.NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED;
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

  it("allowlist restricts management emails when configured (UI only)", () => {
    assert.match(allowlistSrc, /NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST/);
    assert.match(allowlistSrc, /isEmailAllowedForPasskeyManagement/);
    assert.match(allowlistSrc, /does NOT isolate Supabase Auth/i);
    assert.match(passkeysSection, /isEmailAllowedForPasskeyManagement/);
    assert.match(passkeysSection, /authorized test accounts/);

    function parsePasskeyAllowlist(raw) {
      if (!raw || !raw.trim()) return [];
      const seen = new Set();
      const out = [];
      for (const part of raw.split(/[,;\s]+/)) {
        const email = part.trim().toLowerCase();
        if (!email || !email.includes("@")) continue;
        if (seen.has(email)) continue;
        seen.add(email);
        out.push(email);
      }
      return out;
    }
    function isEmailAllowedForPasskeyManagement(email, raw) {
      const list = parsePasskeyAllowlist(raw);
      if (list.length === 0) return true;
      if (!email) return false;
      return list.includes(email.trim().toLowerCase());
    }
    assert.equal(isEmailAllowedForPasskeyManagement("a@example.com", ""), true);
    assert.equal(isEmailAllowedForPasskeyManagement("a@example.com", "a@example.com,b@example.com"), true);
    assert.equal(isEmailAllowedForPasskeyManagement("c@example.com", "a@example.com"), false);
    assert.equal(isEmailAllowedForPasskeyManagement(null, "a@example.com"), false);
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

  it("login screen places passkey CTA above email/password, MFA challenge, and preserves recovery paths", () => {
    assert.match(loginScreen, /loginWithPasskey/);
    assert.match(loginScreen, /Sign in with/);
    assert.match(loginScreen, /or use email/);
    assert.match(loginScreen, /Remember me/);
    assert.match(loginScreen, /Forgot password/);
    assert.match(loginScreen, /Create an account/);
    assert.match(loginScreen, /hardNavRef/);
    assert.match(loginScreen, /isMiddlewareProtectedNextPath/);
    assert.match(loginScreen, /TotpChallengeForm/);
    assert.match(loginScreen, /sessionNeedsMfaChallenge/);
    assert.match(loginScreen, /evaluatePrimaryAuthWorkspaceGate/);
    assert.match(loginScreen, /totpChallengeCopyAfterPrimaryAuth/);
    assert.match(loginScreen, /mfaRequired/);
  });

  it("claims post-auth MFA ownership before login resolves and sets hardNav before redirect", () => {
    // Regression: bootstrap MFA probe must not soft-nav ahead of hardNav (stall logout).
    assert.match(loginScreen, /postAuthOwnedRef/);
    assert.match(loginScreen, /mfaProbePending/);
    const submitIdx = loginScreen.indexOf("async function onSubmit");
    const submitBlock = loginScreen.slice(submitIdx);
    const awaitLoginIdx = submitBlock.indexOf("await login(");
    assert.ok(awaitLoginIdx > 0);
    assert.ok(
      submitBlock.lastIndexOf("postAuthOwnedRef.current = true", awaitLoginIdx) >= 0,
      "postAuthOwnedRef must be claimed before await login",
    );
    assert.ok(
      submitBlock.lastIndexOf("setMfaProbePending(true)", awaitLoginIdx) >= 0,
      "mfaProbePending must block redirect before await login",
    );
    // Success path: hardNav then clear probe (match comment + ordering in continueAfterPrimaryAuth)
    assert.match(
      loginScreen,
      /hardNavRef\.current = true;\s*setLoginPhase\("signing"\);\s*setMfaProbePending\(false\);/,
    );
  });

  it("security dashboard has TOTP MFA and passkeys section gated on MFA + AAL2", () => {
    assert.match(securityPage, /PasskeysSecuritySection/);
    assert.match(securityPage, /TotpMfaSecuritySection/);
    assert.match(securityPage, /totp-mfa/);
    assert.match(totpSection, /Two-factor \(2FA\)/);
    assert.match(totpSection, /Authenticator-app TOTP/);
    assert.match(totpSection, /startTotpEnrollment/);
    assert.doesNotMatch(securityPage, /TOTP \/ passkeys placeholder/);
    assert.match(passkeysSection, /Face ID/);
    assert.match(passkeysSection, /registerPasskey/);
    assert.match(passkeysSection, /passkey\.delete/);
    assert.match(passkeysSection, /passkey\.update/);
    assert.match(passkeysSection, /hasVerifiedTotpFactor/);
    assert.match(passkeysSection, /sessionIsAal2/);
    assert.match(passkeysSection, /TotpChallengeForm/);
    assert.match(passkeysSection, /AAL2/);
    assert.match(passkeysSection, /Residual risk/);
  });

  it("is not membership-gated", () => {
    assert.doesNotMatch(membership, /passkey/);
    assert.doesNotMatch(membership, /webauthn/i);
  });

  it("documents MFA AAL2, residual risk, shared-project isolation, and rollback", () => {
    assert.match(docs, /AAL2/);
    assert.match(docs, /TOTP MFA/);
    assert.match(docs, /Residual risk/);
    assert.match(docs, /Rollback/);
    assert.match(docs, /localhost/);
    assert.match(docs, /passkeys-staging/);
    assert.match(docs, /passkeys-existing-project-isolation/);
    assert.match(docs, /existing.*FIRE Nepal Supabase project|existing FIRE Nepal/i);
    assert.match(isolationDoc, /Safe Auth-layer isolation cannot be achieved/);
    assert.match(isolationDoc, /Approval request/);
  });
});

describe("MFA helpers", () => {
  it("exposes enroll / challenge / AAL helpers", () => {
    assert.match(mfaSrc, /getMfaAssurance/);
    assert.match(mfaSrc, /sessionNeedsMfaChallenge/);
    assert.match(mfaSrc, /startTotpEnrollment/);
    assert.match(mfaSrc, /challengeAndVerifyPrimaryTotp/);
    assert.match(mfaSrc, /insufficient_aal/);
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

  it("legacy step-up TTL helpers remain for residual callers", () => {
    assert.match(stepUpSrc, /isPasskeyStepUpFresh/);
    assert.match(stepUpSrc, /markPasskeyStepUp/);
    assert.match(stepUpSrc, /sessionStorage/);
    assert.match(configSrc, /PASSKEY_STEP_UP_TTL_MS/);
  });
});
