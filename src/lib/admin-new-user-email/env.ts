/**
 * Environment isolation for registration notification emails.
 * Production: admin → ADMIN_NOTIFICATION_EMAIL; welcome → verified member email.
 * Preview / staging: real Resend delivery only to configured *_TEST_EMAIL inboxes.
 * Without test inboxes, mock transport is used (never marks rows as real "sent").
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

/** Strip wrapping quotes Vercel UI sometimes preserves in values. */
export function readEmailEnv(name: string): string | null {
  let v = process.env[name]?.trim() ?? "";
  if (!v) return null;
  if (
    (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
    (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
  ) {
    v = v.slice(1, -1).trim();
  }
  if (!v || !v.includes("@")) return null;
  return v;
}

/** True only for Vercel Production (or non-Vercel forced production). */
export function isAdminNotificationProductionEnv(): boolean {
  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase();
  if (vercelEnv) return vercelEnv === "production";
  return process.env.ADMIN_NOTIFICATION_FORCE_PRODUCTION === "1" && process.env.NODE_ENV === "production";
}

export function getVercelEnvLabel(): string {
  return process.env.VERCEL_ENV?.trim() || "local";
}

/** Non-secret diagnostics for delivery routing (never includes addresses). */
export function getRegistrationDeliveryDiagnostics(): {
  vercelEnv: string;
  isProductionEnv: boolean;
  hasAdminNotificationEmail: boolean;
  hasAdminTestEmail: boolean;
  hasWelcomeTestEmail: boolean;
  hasResendApiKey: boolean;
  adminMode: AdminNotificationDeliveryMode["mode"];
  welcomeMode: WelcomeNotificationDeliveryMode["mode"];
} {
  const admin = resolveAdminNotificationDelivery();
  const welcome = resolveWelcomeNotificationDelivery("member@example.com");
  return {
    vercelEnv: getVercelEnvLabel(),
    isProductionEnv: isAdminNotificationProductionEnv(),
    hasAdminNotificationEmail: Boolean(readEmailEnv("ADMIN_NOTIFICATION_EMAIL")),
    hasAdminTestEmail: Boolean(readEmailEnv("ADMIN_NOTIFICATION_TEST_EMAIL")),
    hasWelcomeTestEmail: Boolean(readEmailEnv("USER_WELCOME_TEST_EMAIL")),
    hasResendApiKey: Boolean(process.env.RESEND_API_KEY?.trim()),
    adminMode: admin.mode,
    welcomeMode: welcome.mode,
  };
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

  return { mode: "mock", reason: `non_production_env:${getVercelEnvLabel()}` };
}

/**
 * Welcome emails go to the member's verified account email in production.
 * Preview/staging use a dedicated test inbox when configured; otherwise mock.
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

  return { mode: "mock", reason: `non_production_env:${getVercelEnvLabel()}` };
}

export function isRealOrTestDeliveryMode(mode: string): boolean {
  return mode === "production" || mode === "test";
}
