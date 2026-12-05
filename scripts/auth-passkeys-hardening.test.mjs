/**
 * Documents Auth-server passkey management gates and FIRE Nepal MFA + AAL2 posture.
 *
 * Run: node --test scripts/auth-passkeys-hardening.test.mjs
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

/**
 * Mirror of supabase/auth requirePasskeyManagementAAL (passkey_webauthn.go):
 * AAL2 is required only when the user already has a verified MFA factor.
 */
function authAllowsPasskeyManagement({ hasVerifiedMfa, sessionAal }) {
  if (hasVerifiedMfa && sessionAal !== "aal2") return false;
  return true;
}

describe("Supabase Auth passkey management AAL matrix", () => {
  it("allows register/delete for non-MFA users at AAL1 (residual Auth API risk)", () => {
    assert.equal(authAllowsPasskeyManagement({ hasVerifiedMfa: false, sessionAal: "aal1" }), true);
  });

  it("blocks register/delete for MFA users at AAL1", () => {
    assert.equal(authAllowsPasskeyManagement({ hasVerifiedMfa: true, sessionAal: "aal1" }), false);
  });

  it("allows register/delete for MFA users at AAL2", () => {
    assert.equal(authAllowsPasskeyManagement({ hasVerifiedMfa: true, sessionAal: "aal2" }), true);
  });
});

describe("FIRE Nepal hardening docs and feature posture", () => {
  const hardening = read("docs/auth/passkeys-security-hardening.md");
  const passkeysDoc = read("docs/auth/passkeys.md");
  const staging = read("docs/auth/passkeys-staging.md");
  const config = read("src/lib/auth/passkeys-config.ts");
  const section = read("src/components/dashboard/PasskeysSecuritySection.tsx");
  const mfa = read("src/lib/auth/mfa.ts");
  const totp = read("src/components/dashboard/TotpMfaSecuritySection.tsx");

  it("implements MFA + AAL2 and documents residual non-MFA Auth risk", () => {
    assert.match(hardening, /App MFA \+ Auth AAL2 implemented/);
    assert.match(hardening, /HasMFAEnabled/);
    assert.match(hardening, /requirePasskeyManagementAAL/);
    assert.match(hardening, /Residual risk/);
    assert.match(hardening, /production Passkeys still OFF/i);
    assert.match(passkeysDoc, /Hardening phase status/);
    assert.match(passkeysDoc, /implemented/i);
    assert.match(mfa, /requirePasskeyManagementAAL|HasMFAEnabled|getMfaAssurance/);
    assert.match(totp, /Enable authenticator 2FA/);
  });

  it("keeps feature flag default-off and gates UI on MFA + AAL2", () => {
    assert.match(config, /isPasskeysFeatureEnabled/);
    assert.match(config, /mfaRequiredForAuthAal2|residualNonMfaApiRisk/);
    assert.match(section, /hasVerifiedTotpFactor/);
    assert.match(section, /NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED/);
    assert.match(section, /AAL2/);
  });

  it("documents isolated staging without requiring production RP changes", () => {
    assert.match(hardening, /passkey-staging\.firenepal\.com/);
    assert.match(hardening, /Separate/);
    assert.match(hardening, /Production.*disabled/i);
    assert.match(staging, /iPhone Face ID/);
    assert.match(staging, /Do not change production/i);
    assert.match(staging, /NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED/);
    assert.match(staging, /passkey-staging\.firenepal\.com/);
  });
});
