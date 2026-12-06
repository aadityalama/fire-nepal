#!/usr/bin/env node
/**
 * Passkey AAL / workspace-gate regressions (no live Auth).
 * Run: npx tsx --test scripts/passkey-session-assurance.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  evaluatePasskeySignInWorkspaceGate,
  evaluatePrimaryAuthWorkspaceGate,
  PASSKEY_AAL_LIMITATION,
  totpChallengeCopyAfterPrimaryAuth,
} from "../src/lib/auth/passkey-session-assurance.ts";
import {
  expectedWebAuthnRpIdForHostname,
  FIRE_PASSKEY_CONTROLLED_TEST_HOST,
  FIRE_PASSKEY_RP_ID_DEDICATED_STAGING,
  FIRE_PASSKEY_RP_ID_PRODUCTION,
  PASSKEY_SECURITY_LIMITATIONS,
} from "../src/lib/auth/passkeys-config.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("evaluatePasskeySignInWorkspaceGate", () => {
  it("opens workspace when no MFA is enrolled (AAL1/AAL1)", () => {
    const gate = evaluatePasskeySignInWorkspaceGate({ currentLevel: "aal1", nextLevel: "aal1" });
    assert.equal(gate.outcome, "open_workspace");
    assert.equal(gate.reason, "no_mfa_enrolled");
  });

  it("requires TOTP when MFA enrolled after passkey (AAL1→AAL2) — no forge/bypass", () => {
    const gate = evaluatePasskeySignInWorkspaceGate({ currentLevel: "aal1", nextLevel: "aal2" });
    assert.equal(gate.outcome, "require_totp_challenge");
    assert.equal(gate.reason, "mfa_enrolled_passkey_is_aal1");
  });

  it("opens workspace when session is already AAL2", () => {
    const gate = evaluatePasskeySignInWorkspaceGate({ currentLevel: "aal2", nextLevel: "aal2" });
    assert.equal(gate.outcome, "open_workspace");
    assert.equal(gate.reason, "aal2_session");
  });

  it("password and passkey both require TOTP when MFA enrolled (Option B UV blocked)", () => {
    const aal = { currentLevel: "aal1", nextLevel: "aal2" };
    const passwordGate = evaluatePrimaryAuthWorkspaceGate(aal, "password");
    const passkeyGate = evaluatePasskeySignInWorkspaceGate(aal);
    assert.equal(passwordGate.outcome, "require_totp_challenge");
    assert.equal(passkeyGate.outcome, "require_totp_challenge");
    assert.equal(passwordGate.reason, "password_mfa_requires_totp");
    assert.equal(passkeyGate.reason, "mfa_enrolled_passkey_is_aal1");
  });
});

describe("totpChallengeCopyAfterPrimaryAuth", () => {
  it("explains Face ID succeeded then authenticator is still required", () => {
    const copy = totpChallengeCopyAfterPrimaryAuth("passkey");
    assert.match(copy.intro, /Face ID|passkey/i);
    assert.match(copy.intro, /AAL1|cannot be skipped/i);
    assert.match(copy.title, /Authenticator/i);
  });

  it("keeps conventional copy for password MFA", () => {
    const copy = totpChallengeCopyAfterPrimaryAuth("password");
    assert.match(copy.title, /6-digit/i);
    assert.doesNotMatch(copy.intro, /Face ID/);
  });
});

describe("expectedWebAuthnRpIdForHostname", () => {
  it("maps production hosts to firenepal.com", () => {
    assert.equal(expectedWebAuthnRpIdForHostname("firenepal.com").expectedRpId, FIRE_PASSKEY_RP_ID_PRODUCTION);
    assert.equal(expectedWebAuthnRpIdForHostname("www.firenepal.com").expectedRpId, FIRE_PASSKEY_RP_ID_PRODUCTION);
  });

  it("maps dedicated staging host to staging RP ID (picker identity)", () => {
    const r = expectedWebAuthnRpIdForHostname(FIRE_PASSKEY_CONTROLLED_TEST_HOST);
    assert.equal(r.expectedRpId, FIRE_PASSKEY_RP_ID_DEDICATED_STAGING);
    assert.match(r.whyPickerShowsDomain, /passkey-staging\.firenepal\.com/);
  });

  it("documents why picker may still show firenepal.com", () => {
    assert.match(PASSKEY_SECURITY_LIMITATIONS.osPickerShowsRpId, /webauthn_rp_id|firenepal\.com/);
    assert.match(PASSKEY_AAL_LIMITATION.passkeySessionIsAal1, /AAL1/);
    assert.match(PASSKEY_AAL_LIMITATION.noAppBypass, /forge AAL2|skip MFA/i);
  });
});

describe("login / security wiring does not bypass AAL2", () => {
  it("LoginScreen uses Auth gate and passkey-specific TOTP copy", () => {
    const login = readFileSync(join(root, "src/components/product/auth/LoginScreen.tsx"), "utf8");
    assert.match(login, /evaluatePrimaryAuthWorkspaceGate/);
    assert.match(login, /totpChallengeCopyAfterPrimaryAuth/);
    assert.match(login, /continueAfterPrimaryAuth\("passkey"\)/);
    assert.match(login, /continueAfterPrimaryAuth\("password"\)/);
    assert.match(login, /require_totp_challenge/);
    assert.match(login, /evaluatePrimaryAuthWorkspaceGate\(aal,\s*method\)/);
    assert.doesNotMatch(login, /fakeAal|forceAal2|skipMfa|FIRE_PASSKEY_LOGIN_SKIPS_TOTP/i);
  });

  it("passkey login logs Auth assurance without claiming AAL2", () => {
    const ctx = readFileSync(join(root, "src/contexts/ProductAuthContext.tsx"), "utf8");
    assert.match(ctx, /Passkey session assurance/);
    assert.match(ctx, /getAuthenticatorAssuranceLevel/);
    assert.match(ctx, /signInWithPasskey/);
  });

  it("staging docs document AAL1 limitation and dedicated staging RP ID", () => {
    const staging = readFileSync(join(root, "docs/auth/passkeys-staging.md"), "utf8");
    assert.match(staging, /AAL1/);
    assert.match(staging, /passkey-staging\.firenepal\.com/);
    assert.match(staging, /do \*\*not\*\* skip|Do \*\*not\*\* skip|do \*\*not\*\* skip/i);
    assert.match(staging, /FIRE Nepal Staging|dedicated staging/i);
  });
});
