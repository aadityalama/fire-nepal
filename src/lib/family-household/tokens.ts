import { createHash, randomBytes } from "node:crypto";

/** Raw invite token (returned once to client/email). Store only the hash. */
export function generateInviteToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: hashInviteToken(raw) };
}

export function hashInviteToken(raw: string): string {
  return createHash("sha256").update(raw.trim(), "utf8").digest("hex");
}

export function buildFamilyInviteAcceptUrl(rawToken: string, origin?: string): string {
  const base =
    origin?.replace(/\/$/, "") ||
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ||
    "https://fire-nepal.com";
  return `${base}/family/invite?token=${encodeURIComponent(rawToken)}`;
}

export function buildFamilyWorkspaceUrl(householdId: string, origin?: string): string {
  const base =
    origin?.replace(/\/$/, "") ||
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ||
    "https://fire-nepal.com";
  return `${base}/family/household/${encodeURIComponent(householdId)}`;
}
