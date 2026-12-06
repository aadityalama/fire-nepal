/**
 * Option B — App login policy + AAL2 step-up (PR #121).
 *
 * Intended UX (when securely supported):
 *   Face ID / passkey → Dashboard
 *   Email + password → TOTP if MFA enrolled → Dashboard
 *   Sensitive actions → real Auth AAL2 (TOTP) step-up
 *
 * SECURITY STOP (2026-12-06):
 * Eligible passkey login exception requires **verified user verification (UV)**
 * from trusted server-validated session claims. Supabase Auth today:
 *   - issues passkey sessions at AAL1 with AMR method `passkey`
 *   - uses WebAuthn `UserVerification: preferred` (not required)
 *   - does **not** store UV on credentials or expose UV in JWT/`amr`
 *     (supabase/auth#2907)
 *
 * Without a trusted UV claim, FIRE Nepal **fails closed**: MFA-enrolled
 * accounts still require TOTP after passkey sign-in. We never forge AAL2,
 * never trust client flags / localStorage / request parameters, and keep
 * the server feature flag **off** in Production.
 *
 * Resume Option B login exception only when Auth exposes a verified UV
 * (or natively treats UV-passkey as AAL2).
 */

import type { MfaAssurance } from "@/lib/auth/mfa";
import { sessionIsAal2, sessionNeedsMfaChallenge } from "@/lib/auth/mfa";

/** Server-only env (not NEXT_PUBLIC_). Default off — Production must stay disabled. */
export const FIRE_PASSKEY_LOGIN_POLICY_ENV = "FIRE_PASSKEY_LOGIN_POLICY_ENABLED" as const;

export type AmrMethod =
  | "passkey"
  | "password"
  | "totp"
  | "otp"
  | "oauth"
  | "magiclink"
  | "recovery"
  | "anonymous"
  | "token_refresh"
  | string;

export type TrustedAmrEntry = {
  method: AmrMethod;
  timestamp?: number;
  /** Present only if Auth someday includes UV evidence in AMR. */
  userVerification?: "required" | "preferred" | "discouraged" | boolean | string;
  verifiedUserVerification?: boolean;
};

export type TrustedSessionClaims = {
  aal?: "aal1" | "aal2" | null;
  amr?: TrustedAmrEntry[] | null;
  /**
   * Explicit UV evidence from a server-validated claim (JWT custom claim,
   * AMR extension, or Auth assurance payload). Absent → not verified.
   */
  userVerificationVerified?: boolean | null;
};

export type PasskeyLoginPolicyDecision =
  | {
      allowWorkspaceWithoutTotp: true;
      reason: "aal2_session" | "no_mfa_enrolled" | "passkey_uv_verified_exception";
    }
  | {
      allowWorkspaceWithoutTotp: false;
      reason:
        | "mfa_requires_totp"
        | "password_session_cannot_use_passkey_exception"
        | "passkey_uv_not_established"
        | "policy_flag_disabled"
        | "missing_trusted_amr"
        | "untrusted_client_signal_rejected";
    };

function envFlagEnabled(raw: string | undefined): boolean {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

/**
 * Server-enforced feature flag. Defaults **off**.
 * Client / NEXT_PUBLIC_ values must never enable the exception alone.
 */
export function isPasskeyLoginPolicyEnabled(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): boolean {
  return envFlagEnabled(env[FIRE_PASSKEY_LOGIN_POLICY_ENV]);
}

/** Production must keep the login-exception flag off. */
export function assertPasskeyLoginPolicyDisabledInProduction(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): { ok: true } | { ok: false; reason: string } {
  const vercelEnv = (env.VERCEL_ENV ?? env.NODE_ENV ?? "").trim().toLowerCase();
  if (vercelEnv === "production" && isPasskeyLoginPolicyEnabled(env)) {
    return {
      ok: false,
      reason: `${FIRE_PASSKEY_LOGIN_POLICY_ENV} must remain disabled in Production until Auth UV claims exist and security sign-off is explicit.`,
    };
  }
  return { ok: true };
}

export function parseAmrEntries(raw: unknown): TrustedAmrEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: TrustedAmrEntry[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const method = (entry as { method?: unknown }).method;
    if (typeof method !== "string" || !method.trim()) continue;
    const timestamp = (entry as { timestamp?: unknown }).timestamp;
    const userVerification = (entry as { userVerification?: unknown }).userVerification;
    const verifiedUserVerification = (entry as { verifiedUserVerification?: unknown })
      .verifiedUserVerification;
    out.push({
      method: method.trim().toLowerCase(),
      timestamp: typeof timestamp === "number" ? timestamp : undefined,
      userVerification:
        typeof userVerification === "string" || typeof userVerification === "boolean"
          ? userVerification
          : undefined,
      verifiedUserVerification:
        typeof verifiedUserVerification === "boolean" ? verifiedUserVerification : undefined,
    });
  }
  return out;
}

/**
 * Decode JWT payload claims without verifying the signature.
 * Callers MUST only use this on tokens already validated by Supabase Auth
 * (`getUser()` / Auth assurance APIs). Never trust a client-supplied JWT string alone.
 */
/** Base64url → UTF-8 without Node `Buffer` (safe in client bundles). */
function decodeBase64UrlUtf8(segment: string): string {
  const b64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const padded = b64 + pad;
  if (typeof atob === "function") {
    const binary = atob(padded);
    if (typeof TextDecoder === "function") {
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return new TextDecoder("utf-8").decode(bytes);
    }
    return binary;
  }
  // Node test path: prefer globalThis.Buffer without a static `Buffer` identifier
  // (keeps client webpack from injecting a Buffer polyfill dependency).
  const Buf = (globalThis as { Buffer?: { from(data: string, enc: string): { toString(enc: string): string } } })
    .Buffer;
  if (Buf) return Buf.from(segment, "base64url").toString("utf8");
  throw new Error("No base64 decoder available");
}

export function readClaimsFromValidatedAccessToken(accessToken: string): TrustedSessionClaims {
  const parts = accessToken.split(".");
  if (parts.length < 2) return {};
  try {
    const json = decodeBase64UrlUtf8(parts[1]!);
    const payload = JSON.parse(json) as Record<string, unknown>;
    const aalRaw = payload.aal;
    const aal = aalRaw === "aal1" || aalRaw === "aal2" ? aalRaw : null;
    const amr = parseAmrEntries(payload.amr);
    const uvClaim = payload.user_verification_verified ?? payload.userVerificationVerified;
    return {
      aal,
      amr,
      userVerificationVerified: typeof uvClaim === "boolean" ? uvClaim : null,
    };
  } catch {
    return {};
  }
}

export function sessionHasPasskeyAmr(claims: TrustedSessionClaims): boolean {
  return (claims.amr ?? []).some((e) => e.method === "passkey");
}

export function sessionHasPasswordAmr(claims: TrustedSessionClaims): boolean {
  return (claims.amr ?? []).some((e) => e.method === "password");
}

/**
 * Trusted UV proof only — never client flags.
 * Today Supabase does not emit this; returns false → fail closed.
 */
export function hasVerifiedUserVerification(claims: TrustedSessionClaims): boolean {
  if (claims.userVerificationVerified === true) return true;
  for (const entry of claims.amr ?? []) {
    if (entry.method !== "passkey") continue;
    if (entry.verifiedUserVerification === true) return true;
    if (entry.userVerification === true || entry.userVerification === "required") return true;
  }
  return false;
}

export const PASSKEY_UV_SECURITY_STOP = {
  status: "blocked" as const,
  code: "passkey_uv_not_in_session_claims",
  summary:
    "Option B passkey→Dashboard without TOTP is blocked: Supabase Auth does not expose verified user verification in trusted session claims.",
  evidence: [
    "Auth passkey WebAuthn config uses UserVerification: preferred (not required).",
    "UV flag is not stored on auth.webauthn_credentials and is not present in session AMR (supabase/auth#2907).",
    "JWT claims document aal + amr.method/timestamp only — no user_verification field.",
    "Client WebAuthn flags / localStorage / request params are untrusted and forbidden.",
  ],
  resumeWhen:
    "Supabase Auth requires UV for passkey sign-in and surfaces verified UV in JWT/AMR (or treats UV-passkey as AAL2). Then re-evaluate Option B behind FIRE_PASSKEY_LOGIN_POLICY_ENABLED.",
} as const;

/**
 * Evaluate whether a session may open the workspace without a TOTP challenge.
 *
 * Untrusted inputs (clientMethodHint, clientFlags) can only make the decision
 * *stricter* — they can never grant the passkey exception.
 */
export function evaluatePasskeyLoginPolicy(input: {
  aal: MfaAssurance;
  claims: TrustedSessionClaims;
  /** Ignored for grants — password path never receives the passkey exception. */
  clientMethodHint?: "password" | "passkey" | null;
  clientClaimsPasskey?: boolean;
  clientUvFlag?: boolean;
  policyEnabled?: boolean;
}): PasskeyLoginPolicyDecision {
  const { aal, claims } = input;

  // Reject any attempt to grant via client-only signals.
  if (input.clientClaimsPasskey === true || input.clientUvFlag === true) {
    if (!sessionHasPasskeyAmr(claims) || !hasVerifiedUserVerification(claims)) {
      return { allowWorkspaceWithoutTotp: false, reason: "untrusted_client_signal_rejected" };
    }
  }

  if (sessionIsAal2(aal) || claims.aal === "aal2") {
    return { allowWorkspaceWithoutTotp: true, reason: "aal2_session" };
  }

  if (!sessionNeedsMfaChallenge(aal)) {
    return { allowWorkspaceWithoutTotp: true, reason: "no_mfa_enrolled" };
  }

  // MFA enrolled + AAL1: password path always requires TOTP.
  if (sessionHasPasswordAmr(claims) && !sessionHasPasskeyAmr(claims)) {
    return { allowWorkspaceWithoutTotp: false, reason: "password_session_cannot_use_passkey_exception" };
  }

  if (input.clientMethodHint === "password") {
    return { allowWorkspaceWithoutTotp: false, reason: "password_session_cannot_use_passkey_exception" };
  }

  const policyOn = input.policyEnabled ?? isPasskeyLoginPolicyEnabled();
  if (!policyOn) {
    return { allowWorkspaceWithoutTotp: false, reason: "policy_flag_disabled" };
  }

  if (!sessionHasPasskeyAmr(claims)) {
    return { allowWorkspaceWithoutTotp: false, reason: "missing_trusted_amr" };
  }

  if (!hasVerifiedUserVerification(claims)) {
    return { allowWorkspaceWithoutTotp: false, reason: "passkey_uv_not_established" };
  }

  // Reachable only when Auth emits verified UV in trusted claims.
  return { allowWorkspaceWithoutTotp: true, reason: "passkey_uv_verified_exception" };
}

/**
 * Map policy → login UI gate. Preserves password TOTP; passkey exception
 * only when evaluatePasskeyLoginPolicy grants it (currently never for MFA).
 */
export function workspaceGateFromLoginPolicy(
  decision: PasskeyLoginPolicyDecision,
): {
  outcome: "open_workspace" | "require_totp_challenge";
  reason: string;
} {
  if (decision.allowWorkspaceWithoutTotp) {
    return { outcome: "open_workspace", reason: decision.reason };
  }
  return { outcome: "require_totp_challenge", reason: decision.reason };
}
