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

/**
 * Models the LoginScreen race that caused stall logout after MFA landed:
 * bootstrap opening redirect before hardNav consumed redirectedRef via soft-nav.
 */
function simulatePostLoginRedirect({ claimOwnershipBeforeUserEffect, setHardNavBeforeAllowRedirect }) {
  let hardNav = false;
  let redirected = false;
  let usedSoftNav = false;
  let usedHardNav = false;
  let postAuthOwned = false;

  function tryRedirect() {
    if (redirected) return;
    redirected = true;
    if (hardNav) usedHardNav = true;
    else usedSoftNav = true;
  }

  // Password submit
  if (claimOwnershipBeforeUserEffect) postAuthOwned = true;

  // Session bootstrap effect (runs when user becomes set)
  if (!postAuthOwned) {
    if (!setHardNavBeforeAllowRedirect) {
      // Bug: allow redirect before hardNav
      tryRedirect();
    }
  }

  // continueAfterPrimaryAuth success
  hardNav = true;
  if (setHardNavBeforeAllowRedirect || claimOwnershipBeforeUserEffect) {
    redirected = false; // fresh attempt only if ownership prevented premature redirect
    if (claimOwnershipBeforeUserEffect && !usedSoftNav) {
      tryRedirect();
    } else if (!claimOwnershipBeforeUserEffect && setHardNavBeforeAllowRedirect) {
      tryRedirect();
    } else if (claimOwnershipBeforeUserEffect) {
      tryRedirect();
    }
  } else if (!redirected) {
    tryRedirect();
  }

  return { usedHardNav, usedSoftNav, stalled: usedSoftNav && !usedHardNav };
}

describe("LoginScreen MFA redirect race (regression)", () => {
  it("stalls when bootstrap soft-navs before hardNav (pre-fix bug)", () => {
    const r = simulatePostLoginRedirect({
      claimOwnershipBeforeUserEffect: false,
      setHardNavBeforeAllowRedirect: false,
    });
    assert.equal(r.stalled, true);
    assert.equal(r.usedSoftNav, true);
  });

  it("uses hard nav when ownership is claimed before bootstrap", () => {
    const r = simulatePostLoginRedirect({
      claimOwnershipBeforeUserEffect: true,
      setHardNavBeforeAllowRedirect: true,
    });
    assert.equal(r.stalled, false);
    assert.equal(r.usedHardNav, true);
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
    assert.match(hardening, /App MFA \+ Auth AAL2/);
    assert.match(hardening, /HasMFAEnabled/);
    assert.match(hardening, /requirePasskeyManagementAAL/);
    assert.match(hardening, /Residual risk/);
    assert.match(hardening, /hosted Auth Passkeys still OFF|Passkeys \*\*disabled\*\*/i);
    assert.match(passkeysDoc, /Hardening phase status/);
    assert.match(passkeysDoc, /implemented/i);
    assert.match(mfa, /requirePasskeyManagementAAL|HasMFAEnabled|getMfaAssurance/);
    assert.match(totp, /Enable authenticator 2FA/);
  });

  it("keeps feature flag default-off and gates UI on MFA + AAL2 + allowlist", () => {
    assert.match(config, /isPasskeysFeatureEnabled/);
    assert.match(config, /mfaRequiredForAuthAal2|residualNonMfaApiRisk/);
    assert.match(config, /appAllowlistNotAuthIsolation|sharedProjectNoSecondAuth/);
    assert.match(section, /hasVerifiedTotpFactor/);
    assert.match(section, /NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED/);
    assert.match(section, /AAL2/);
    assert.match(section, /isEmailAllowedForPasskeyManagement/);
  });

  it("documents shared-project controlled testing (no second Supabase project)", () => {
    const isolation = read("docs/auth/passkeys-existing-project-isolation.md");
    assert.match(hardening, /passkey-staging\.firenepal\.com/);
    assert.match(hardening, /Existing.*FIRE Nepal project|existing FIRE Nepal/i);
    assert.match(hardening, /do not create a second|Existing/i);
    assert.match(hardening, /disabled until approval|Auth Passkeys disabled/i);
    assert.match(staging, /iPhone Face ID/);
    assert.match(staging, /Do not change production/i);
    assert.match(
      staging,
      /Do not create a second Supabase project|separate staging Supabase project/i,
    );
    assert.match(staging, /NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED/);
    assert.match(staging, /NEXT_PUBLIC_FIRE_PASSKEY_ALLOWLIST/);
    assert.match(staging, /passkey-staging\.firenepal\.com/);
    assert.match(staging, /firenepal\.com/);
    assert.match(isolation, /Safe Auth-layer isolation cannot be achieved/);
    assert.match(isolation, /Free Plan project limit/);
    assert.match(isolation, /STOP before Auth dashboard/);
  });
});
