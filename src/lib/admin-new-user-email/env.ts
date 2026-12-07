/**
 * Environment isolation for admin new-user registration emails.
 * Production sends to ADMIN_NOTIFICATION_EMAIL.
 * Preview / staging / development never use the production admin inbox.
 */

export type AdminNotificationDeliveryMode =
  | { mode: "production"; to: string }
  | { mode: "test"; to: string }
  | { mode: "mock"; reason: string }
  | { mode: "skip"; reason: string };

function readEmailEnv(name: string): string | null {
  const v = process.env[name]?.trim();
  if (!v || !v.includes("@")) return null;
  return v;
}

/** True only for Vercel Production (or non-Vercel NODE_ENV=production without preview). */
export function isAdminNotificationProductionEnv(): boolean {
  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase();
  if (vercelEnv) return vercelEnv === "production";
  // Local / non-Vercel: never treat as production delivery unless explicitly forced.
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
  if (testTo) {
    return { mode: "test", to: testTo };
  }

  // Preview / staging / local without a dedicated test inbox: mock transport (no Resend call).
  const vercelEnv = process.env.VERCEL_ENV?.trim() || "local";
  return {
    mode: "mock",
    reason: `non_production_env:${vercelEnv}`,
  };
}
