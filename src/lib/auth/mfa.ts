/**
 * Supabase Auth TOTP MFA helpers.
 *
 * Once a verified MFA factor exists, Auth enforces AAL2 for passkey register/delete
 * (`requirePasskeyManagementAAL`). First-factor TOTP enrollment is allowed at AAL1.
 */

import type { Factor } from "@supabase/supabase-js";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser-client";

export type MfaAssurance = {
  currentLevel: "aal1" | "aal2" | null;
  nextLevel: "aal1" | "aal2" | null;
};

export type TotpFactorSummary = {
  id: string;
  friendlyName: string | null;
  status: Factor["status"];
  createdAt: string;
};

function asAalLevel(value: string | null): MfaAssurance["currentLevel"] {
  return value === "aal1" || value === "aal2" ? value : null;
}

export async function getMfaAssurance(): Promise<MfaAssurance> {
  const sb = getSupabaseBrowserClient();
  const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  return {
    currentLevel: asAalLevel(data.currentLevel),
    nextLevel: asAalLevel(data.nextLevel),
  };
}

export function sessionNeedsMfaChallenge(aal: MfaAssurance): boolean {
  return aal.currentLevel === "aal1" && aal.nextLevel === "aal2";
}

export function sessionIsAal2(aal: MfaAssurance): boolean {
  return aal.currentLevel === "aal2";
}

export async function listVerifiedTotpFactors(): Promise<TotpFactorSummary[]> {
  const sb = getSupabaseBrowserClient();
  const { data, error } = await sb.auth.mfa.listFactors();
  if (error) throw error;
  return (data.totp ?? [])
    .filter((f) => f.status === "verified")
    .map((f) => ({
      id: f.id,
      friendlyName: f.friendly_name ?? null,
      status: f.status,
      createdAt: f.created_at,
    }));
}

export async function hasVerifiedTotpFactor(): Promise<boolean> {
  const factors = await listVerifiedTotpFactors();
  return factors.length > 0;
}

export type TotpEnrollStart = {
  factorId: string;
  qrCode: string;
  secret: string;
  uri: string;
};

export async function startTotpEnrollment(friendlyName = "FIRE Nepal"): Promise<TotpEnrollStart> {
  const sb = getSupabaseBrowserClient();
  const { data, error } = await sb.auth.mfa.enroll({
    factorType: "totp",
    friendlyName,
  });
  if (error) throw error;
  if (!data.totp) throw new Error("Authenticator enrollment did not return a TOTP secret.");
  return {
    factorId: data.id,
    qrCode: data.totp.qr_code,
    secret: data.totp.secret,
    uri: data.totp.uri,
  };
}

export async function verifyTotpCode(factorId: string, code: string): Promise<void> {
  const cleaned = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleaned)) {
    throw new Error("Enter the 6-digit code from your authenticator app.");
  }
  const sb = getSupabaseBrowserClient();
  const challenge = await sb.auth.mfa.challenge({ factorId });
  if (challenge.error) throw challenge.error;
  const verify = await sb.auth.mfa.verify({
    factorId,
    challengeId: challenge.data.id,
    code: cleaned,
  });
  if (verify.error) throw verify.error;
}

/** Challenge + verify the first verified TOTP factor (login / step-up). */
export async function challengeAndVerifyPrimaryTotp(code: string): Promise<void> {
  const factors = await listVerifiedTotpFactors();
  const primary = factors[0];
  if (!primary) throw new Error("No authenticator is enrolled on this account.");
  await verifyTotpCode(primary.id, code);
}

export async function unenrollTotpFactor(factorId: string): Promise<void> {
  const sb = getSupabaseBrowserClient();
  const { error } = await sb.auth.mfa.unenroll({ factorId });
  if (error) throw error;
}

export function mapMfaError(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const code = typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "";
  const lower = message.toLowerCase();
  if (code === "insufficient_aal" || lower.includes("aal2")) {
    return "Additional authenticator verification is required. Enter your 6-digit code and try again.";
  }
  if (lower.includes("invalid") && lower.includes("code")) {
    return "That authenticator code is invalid or expired. Try a new code.";
  }
  if (lower.includes("failed to fetch") || lower.includes("network")) {
    return "Network connection issue. Check your internet connection and try again.";
  }
  return message || "Authenticator verification failed. Please try again.";
}
