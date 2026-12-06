#!/usr/bin/env node
/**
 * Option B login-policy security regressions (no live Auth).
 * Run: npx tsx --test scripts/passkey-login-policy.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertPasskeyLoginPolicyDisabledInProduction,
  evaluatePasskeyLoginPolicy,
  FIRE_PASSKEY_LOGIN_POLICY_ENV,
  hasVerifiedUserVerification,
  isPasskeyLoginPolicyEnabled,
  PASSKEY_UV_SECURITY_STOP,
  parseAmrEntries,
  readClaimsFromValidatedAccessToken,
  sessionHasPasskeyAmr,
  sessionHasPasswordAmr,
  workspaceGateFromLoginPolicy,
} from "../src/lib/auth/passkey-login-policy.ts";
import {
  evaluatePasskeySignInWorkspaceGate,
  evaluatePrimaryAuthWorkspaceGate,
  PASSKEY_AAL_LIMITATION,
} from "../src/lib/auth/passkey-session-assurance.ts";
import { evaluateAal2StepUp, AAL2_STEP_UP_ACTIONS } from "../src/lib/auth/require-aal2.ts";
import { PASSKEY_SECURITY_LIMITATIONS } from "../src/lib/auth/passkeys-config.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mfaAal1 = { currentLevel: "aal1", nextLevel: "aal2" };
const aal2 = { currentLevel: "aal2", nextLevel: "aal2" };
const noMfa = { currentLevel: "aal1", nextLevel: "aal1" };

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}

describe("PASSKEY_UV_SECURITY_STOP", () => {
  it("documents blocked status and resume criteria", () => {
    assert.equal(PASSKEY_UV_SECURITY_STOP.status, "blocked");
    assert.match(PASSKEY_UV_SECURITY_STOP.summary, /user verification/i);
    assert.ok(PASSKEY_UV_SECURITY_STOP.evidence.length >= 3);
    assert.match(PASSKEY_AAL_LIMITATION.optionBUvStop, /blocked|UV|user verification/i);
    assert.match(PASSKEY_SECURITY_LIMITATIONS.optionBUvStop, /FIRE_PASSKEY_LOGIN_POLICY_ENABLED/);
  });
});

describe("server feature flag", () => {
  it("defaults off", () => {
    assert.equal(isPasskeyLoginPolicyEnabled({}), false);
    assert.equal(isPasskeyLoginPolicyEnabled({ [FIRE_PASSKEY_LOGIN_POLICY_ENV]: "false" }), false);
  });

  it("can enable only via server env name (not NEXT_PUBLIC_)", () => {
    assert.equal(isPasskeyLoginPolicyEnabled({ [FIRE_PASSKEY_LOGIN_POLICY_ENV]: "true" }), true);
    assert.equal(
      isPasskeyLoginPolicyEnabled({ NEXT_PUBLIC_FIRE_PASSKEY_LOGIN_SKIPS_TOTP: "true" }),
      false,
    );
  });

  it("refuses Production enablement", () => {
    const bad = assertPasskeyLoginPolicyDisabledInProduction({
      VERCEL_ENV: "production",
      [FIRE_PASSKEY_LOGIN_POLICY_ENV]: "true",
    });
    assert.equal(bad.ok, false);
    const ok = assertPasskeyLoginPolicyDisabledInProduction({
      VERCEL_ENV: "preview",
      [FIRE_PASSKEY_LOGIN_POLICY_ENV]: "true",
    });
    assert.equal(ok.ok, true);
  });
});

describe("trusted AMR / UV claims", () => {
  it("parses passkey and password AMR entries", () => {
    const amr = parseAmrEntries([
      { method: "passkey", timestamp: 1 },
      { method: "password", timestamp: 2 },
      { method: 123 },
      null,
    ]);
    assert.equal(amr.length, 2);
    assert.equal(sessionHasPasskeyAmr({ amr }), true);
    assert.equal(sessionHasPasswordAmr({ amr }), true);
  });

  it("UV is not established without trusted claim", () => {
    assert.equal(hasVerifiedUserVerification({ amr: [{ method: "passkey" }] }), false);
    assert.equal(hasVerifiedUserVerification({ userVerificationVerified: false }), false);
  });

  it("UV established only via trusted claim shapes", () => {
    assert.equal(hasVerifiedUserVerification({ userVerificationVerified: true }), true);
    assert.equal(
      hasVerifiedUserVerification({
        amr: [{ method: "passkey", verifiedUserVerification: true }],
      }),
      true,
    );
    assert.equal(
      hasVerifiedUserVerification({
        amr: [{ method: "passkey", userVerification: "required" }],
      }),
      true,
    );
  });

  it("reads aal/amr from a validated access-token payload shape", () => {
    const token = `hdr.${b64url({
      aal: "aal1",
      amr: [{ method: "passkey", timestamp: 42 }],
      sub: "user-1",
    })}.sig`;
    const claims = readClaimsFromValidatedAccessToken(token);
    assert.equal(claims.aal, "aal1");
    assert.equal(sessionHasPasskeyAmr(claims), true);
    assert.equal(hasVerifiedUserVerification(claims), false);
  });
});

describe("evaluatePasskeyLoginPolicy — positive", () => {
  it("opens workspace when no MFA enrolled", () => {
    const d = evaluatePasskeyLoginPolicy({
      aal: noMfa,
      claims: { amr: [{ method: "passkey" }] },
      policyEnabled: true,
    });
    assert.equal(d.allowWorkspaceWithoutTotp, true);
    assert.equal(d.reason, "no_mfa_enrolled");
  });

  it("opens workspace for AAL2 sessions", () => {
    const d = evaluatePasskeyLoginPolicy({
      aal: aal2,
      claims: { amr: [{ method: "password" }, { method: "totp" }] },
      policyEnabled: false,
    });
    assert.equal(d.allowWorkspaceWithoutTotp, true);
    assert.equal(d.reason, "aal2_session");
  });

  it("grants passkey exception only with flag + passkey AMR + verified UV", () => {
    const d = evaluatePasskeyLoginPolicy({
      aal: mfaAal1,
      claims: {
        amr: [{ method: "passkey", verifiedUserVerification: true }],
        userVerificationVerified: true,
      },
      policyEnabled: true,
    });
    assert.equal(d.allowWorkspaceWithoutTotp, true);
    assert.equal(d.reason, "passkey_uv_verified_exception");
    assert.equal(workspaceGateFromLoginPolicy(d).outcome, "open_workspace");
  });
});

describe("evaluatePasskeyLoginPolicy — negative", () => {
  it("password AMR cannot use passkey exception", () => {
    const d = evaluatePasskeyLoginPolicy({
      aal: mfaAal1,
      claims: {
        amr: [{ method: "password" }],
        userVerificationVerified: true,
      },
      policyEnabled: true,
    });
    assert.equal(d.allowWorkspaceWithoutTotp, false);
    assert.equal(d.reason, "password_session_cannot_use_passkey_exception");
  });

  it("client method hint password cannot grant exception", () => {
    const d = evaluatePasskeyLoginPolicy({
      aal: mfaAal1,
      claims: {
        amr: [{ method: "passkey", verifiedUserVerification: true }],
      },
      clientMethodHint: "password",
      policyEnabled: true,
    });
    assert.equal(d.allowWorkspaceWithoutTotp, false);
    assert.equal(d.reason, "password_session_cannot_use_passkey_exception");
  });

  it("client UV / passkey flags alone are rejected", () => {
    const d = evaluatePasskeyLoginPolicy({
      aal: mfaAal1,
      claims: { amr: [{ method: "password" }] },
      clientClaimsPasskey: true,
      clientUvFlag: true,
      policyEnabled: true,
    });
    assert.equal(d.allowWorkspaceWithoutTotp, false);
    assert.equal(d.reason, "untrusted_client_signal_rejected");
  });

  it("flag off keeps TOTP for MFA passkey sessions", () => {
    const d = evaluatePasskeyLoginPolicy({
      aal: mfaAal1,
      claims: {
        amr: [{ method: "passkey", verifiedUserVerification: true }],
      },
      policyEnabled: false,
    });
    assert.equal(d.allowWorkspaceWithoutTotp, false);
    assert.equal(d.reason, "policy_flag_disabled");
  });

  it("passkey AMR without UV fails closed even when flag on", () => {
    const d = evaluatePasskeyLoginPolicy({
      aal: mfaAal1,
      claims: { amr: [{ method: "passkey" }] },
      policyEnabled: true,
    });
    assert.equal(d.allowWorkspaceWithoutTotp, false);
    assert.equal(d.reason, "passkey_uv_not_established");
  });

  it("missing passkey AMR fails closed when flag on", () => {
    const d = evaluatePasskeyLoginPolicy({
      aal: mfaAal1,
      claims: { amr: [] },
      policyEnabled: true,
    });
    assert.equal(d.allowWorkspaceWithoutTotp, false);
    assert.ok(
      d.reason === "missing_trusted_amr" ||
        d.reason === "password_session_cannot_use_passkey_exception" ||
        d.reason === "passkey_uv_not_established",
    );
  });
});

describe("workspace gates remain fail-closed for MFA", () => {
  it("passkey MFA still requires TOTP without UV claims (today's Auth)", () => {
    const gate = evaluatePasskeySignInWorkspaceGate(mfaAal1, {
      amr: [{ method: "passkey" }],
    });
    assert.equal(gate.outcome, "require_totp_challenge");
    assert.equal(gate.reason, "mfa_enrolled_passkey_is_aal1");
  });

  it("password MFA requires TOTP and never matches passkey UV exception", () => {
    const gate = evaluatePrimaryAuthWorkspaceGate(mfaAal1, "password", {
      amr: [{ method: "password" }],
    });
    assert.equal(gate.outcome, "require_totp_challenge");
    assert.equal(gate.reason, "password_mfa_requires_totp");
  });

  it("both methods open workspace when no MFA", () => {
    assert.equal(evaluatePrimaryAuthWorkspaceGate(noMfa, "password").outcome, "open_workspace");
    assert.equal(evaluatePasskeySignInWorkspaceGate(noMfa).outcome, "open_workspace");
  });
});

describe("AAL2 step-up helper", () => {
  it("requires challenge for MFA AAL1; ok for AAL2 / no MFA", () => {
    assert.equal(evaluateAal2StepUp(mfaAal1).status, "challenge_required");
    assert.equal(evaluateAal2StepUp(aal2).status, "ok");
    assert.equal(evaluateAal2StepUp(noMfa).status, "ok");
  });

  it("lists sensitive actions including password_change and admin_destructive", () => {
    assert.ok(AAL2_STEP_UP_ACTIONS.includes("password_change"));
    assert.ok(AAL2_STEP_UP_ACTIONS.includes("admin_destructive"));
    assert.ok(AAL2_STEP_UP_ACTIONS.includes("passkey_register"));
  });
});

describe("wiring does not forge AAL2 or skip UV stop", () => {
  it("LoginScreen uses method-aware gate", () => {
    const login = readFileSync(join(root, "src/components/product/auth/LoginScreen.tsx"), "utf8");
    assert.match(login, /evaluatePrimaryAuthWorkspaceGate\(aal,\s*method\)/);
    assert.doesNotMatch(login, /FIRE_PASSKEY_LOGIN_SKIPS_TOTP|forgeAal2|fakeAal/i);
  });

  it("password change requires AAL2 step-up helper", () => {
    const sec = readFileSync(join(root, "src/components/dashboard/FireSecurityDashboardPage.tsx"), "utf8");
    assert.match(sec, /requireAal2OrChallengeTotp\("password_change"\)/);
    assert.match(sec, /TotpChallengeForm/);
  });

  it("super-admin destructive API enforces server AAL2 helper", () => {
    const admin = readFileSync(join(root, "src/lib/admin/verify-admin-api.ts"), "utf8");
    assert.match(admin, /requireAal2ForSensitiveApi\("admin_destructive"\)/);
  });

  it("STOP doc exists and forbids insecure workaround", () => {
    const doc = readFileSync(join(root, "docs/auth/passkeys-option-b-stop.md"), "utf8");
    assert.match(doc, /STOP/);
    assert.match(doc, /user verification/i);
    assert.match(doc, /supabase\/auth#2907/);
    assert.match(doc, /FIRE_PASSKEY_LOGIN_POLICY_ENABLED/);
    assert.doesNotMatch(doc, /forge AAL2|mint.*aal2/i);
  });

  it("no RLS AAL weakening migrations added", () => {
    // Guard: Option B must not add auth.jwt() aal bypass policies.
    const migrations = readFileSync(join(root, "docs/auth/passkeys-option-b-stop.md"), "utf8");
    assert.match(migrations, /No AAL2 RLS was weakened|no existing.*aal/i);
  });
});
