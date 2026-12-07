/**
 * Environment isolation for registration notification emails.
 * Production: admin → ADMIN_NOTIFICATION_EMAIL; welcome → verified member email.
 * Preview / staging / development never send real production traffic by default.
 */

export type AdminNotificationDeliveryMode =
  | { mode: "production"; to: string }
  | { mode: "test"; to: string }
  | { mode: "mock"; reason: string }
  | { mode: "skip"; reason: string };

export type WelcomeNotificationDeliveryMode =
  | { mode: "production"; to: string }
  | { mode: "test"; to: string }
  | { mode: "mock"; reason: string }
  | { mode: "skip"; reason: string };

function readEmailEnv(name: string): string | null {
  const v = process.env[name]?.trim();
  if (!v || !v.includes("@")) return null;
  return v;
}

/** True only for Vercel Production (or non-Vercel forced production). */
export function isAdminNotificationProductionEnv(): boolean {
  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase();
  if (vercelEnv) return vercelEnv === "production";
  return process.env.ADMIN_NOTIFICATION_FORCE_PRODUCTION === "1" && process.env.NODE_ENV === "production";
}

/**
 * Resolves where (or whether) to deliver the admin registration email.
 * Never returns the production ADMIN_NOTIFICATION_EMAIL outside production.
 */
export function resolveAdminNotificationDelivery(): AdminNotificationDeliveryMode {
  if (isAdminNotificationProductionEnv()) {
    const to = readEmailEnv("ADMIN_NOTIFICATION_EMAIL");
    if (!to) return { mode: "skip", reason: "recipient_not_configured" };
    return { mode: "production", to };
  }

  const testTo = readEmailEnv("ADMIN_NOTIFICATION_TEST_EMAIL");
  if (testTo) return { mode: "test", to: testTo };

  const vercelEnv = process.env.VERCEL_ENV?.trim() || "local";
  return { mode: "mock", reason: `non_production_env:${vercelEnv}` };
}

/**
 * Welcome emails go to the member's verified account email in production.
 * Preview/staging use mock transport or a dedicated test inbox.
 */
export function resolveWelcomeNotificationDelivery(memberEmail: string): WelcomeNotificationDeliveryMode {
  const normalized = memberEmail.trim().toLowerCase();
  if (!normalized.includes("@")) return { mode: "skip", reason: "invalid_member_email" };

  if (isAdminNotificationProductionEnv()) {
    return { mode: "production", to: normalized };
  }

  const testTo =
    readEmailEnv("USER_WELCOME_TEST_EMAIL") || readEmailEnv("ADMIN_NOTIFICATION_TEST_EMAIL");
  if (testTo) return { mode: "test", to: testTo };

  const vercelEnv = process.env.VERCEL_ENV?.trim() || "local";
  return { mode: "mock", reason: `non_production_env:${vercelEnv}` };
}
