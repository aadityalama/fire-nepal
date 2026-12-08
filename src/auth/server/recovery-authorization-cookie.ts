/**
 * Signed httpOnly proof that the caller completed a genuine password-recovery
 * step (OTP verify or recovery email link), not merely any authenticated session.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export const RECOVERY_AUTHORIZATION_COOKIE = "fn_pw_recovery_auth";

/** Recovery set-password window — keep short; user already verified OTP/link. */
export const RECOVERY_AUTHORIZATION_TTL_MS = 15 * 60_000;

export type RecoveryAuthorizationPayload = {
  v: 1;
  userId: string;
  email: string;
  expMs: number;
};

function normEmail(email: string): string {
  return email.trim().toLowerCase();
}

function signPayload(payloadB64: string, secret: string): string {
  return createHmac("sha256", secret).update(`fnrecauth|v1|${payloadB64}`).digest("base64url");
}

export function buildRecoveryAuthorizationCookie(params: {
  secret: string;
  userId: string;
  email: string;
  nowMs?: number;
  ttlMs?: number;
}): { cookieValue: string; expMs: number } {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.ttlMs ?? RECOVERY_AUTHORIZATION_TTL_MS;
  const payload: RecoveryAuthorizationPayload = {
    v: 1,
    userId: params.userId,
    email: normEmail(params.email),
    expMs: nowMs + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(payloadB64, params.secret);
  return { cookieValue: `${payloadB64}.${sig}`, expMs: payload.expMs };
}

export function parseRecoveryAuthorizationCookie(
  raw: string | undefined,
  secret: string,
  nowMs = Date.now(),
): RecoveryAuthorizationPayload | null {
  if (!raw || raw.length < 16) return null;
  const dot = raw.lastIndexOf(".");
  if (dot <= 0) return null;
  const payloadB64 = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = signPayload(payloadB64, secret);
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as RecoveryAuthorizationPayload;
    if (parsed?.v !== 1) return null;
    if (typeof parsed.userId !== "string" || !parsed.userId) return null;
    if (typeof parsed.email !== "string" || !parsed.email.includes("@")) return null;
    if (typeof parsed.expMs !== "number" || parsed.expMs < nowMs) return null;
    return { ...parsed, email: normEmail(parsed.email) };
  } catch {
    return null;
  }
}

export function recoveryAuthorizationMatchesUser(
  proof: RecoveryAuthorizationPayload,
  user: { id: string; email?: string | null },
): boolean {
  if (proof.userId !== user.id) return false;
  const email = typeof user.email === "string" ? normEmail(user.email) : "";
  if (!email) return false;
  return proof.email === email;
}

export function recoveryAuthorizationCookieOptions(expMs: number): {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: string;
  expires: Date;
} {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(expMs),
  };
}

export function clearRecoveryAuthorizationCookieOptions(): {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: string;
  maxAge: 0;
} {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  };
}
