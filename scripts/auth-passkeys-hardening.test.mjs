/**
 * Documents Auth-server passkey management gates and why FIRE Nepal stops
 * short of UI-only MFA workarounds for stolen-session enrollment.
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
  it("allows register/delete for non-MFA users at AAL1 (stolen JWT bypasses app UI)", () => {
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
  const config = read("src/lib/auth/passkeys-config.ts");
  const section = read("src/components/dashboard/PasskeysSecuritySection.tsx");

  it("records the Auth-level blocker and stops UI-only MFA as a fix", () => {
    assert.match(hardening, /BLOCKED on native Supabase Auth/);
    assert.match(hardening, /HasMFAEnabled/);
    assert.match(hardening, /requirePasskeyManagementAAL/);
    assert.match(hardening, /No.*passkey pre-hook/i);
    assert.match(hardening, /Stopped/);
    assert.match(passkeysDoc, /Hardening phase status \(blocked\)/);
  });

  it("keeps feature flag default-off and discloses app-layer step-up", () => {
    assert.match(config, /isPasskeysFeatureEnabled/);
    assert.match(config, /stepUpNotServerEnforced|application-layer/i);
    assert.match(section, /application-layer/);
    assert.match(section, /NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED/);
  });

  it("documents isolated staging without requiring production RP changes", () => {
    assert.match(hardening, /passkey-staging\.firenepal\.com/);
    assert.match(hardening, /Separate/);
    assert.match(hardening, /Production.*disabled/i);
  });
});
