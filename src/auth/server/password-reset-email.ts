import { buildLegacyPasswordResetOtpEmail, buildPasswordChangedSecurityEmail } from "@/auth/server/password-recovery-email-template";
import { maskEmailForLogs } from "@/lib/auth/password-recovery";
import { FIRE_NEPAL_CANONICAL_ORIGIN } from "@/lib/brand/site-seo";
import { resolveApprovalEmailLogoUrl } from "@/lib/membership-approval-email/email-templates";
import { resolveResendFromAddress, sendEmailViaResend } from "@/lib/resend-api";

/**
 * Stable public logo for transactional security emails.
 * Must be non-redirecting HTTPS that returns HTTP 200 + image/png (email clients
 * often fail on apex→www 307s and Vercel preview SSO URLs).
 */
export const FIRE_NEPAL_PASSWORD_CHANGED_LOGO_URL = `${FIRE_NEPAL_CANONICAL_ORIGIN}/email-logo.png`;

const LOG_PREFIX = "[FIRE Nepal auth][password-reset-email]";

export type SendPasswordResetEmailResult =
  | { ok: true; resendId?: string; httpStatus: number }
  | { ok: false; httpStatus: number; message: string };

export async function sendPasswordResetOtpEmail(params: {
  toEmail: string;
  otp: string;
  expiresInMinutes: number;
  resetPageUrl?: string;
}): Promise<SendPasswordResetEmailResult> {
  const { toEmail, otp, expiresInMinutes, resetPageUrl } = params;
  const from = resolveResendFromAddress();
  const built = buildLegacyPasswordResetOtpEmail({
    otp,
    expiresInMinutes,
    logoUrl: resolveApprovalEmailLogoUrl(),
    resetPageUrl,
  });

  const masked = maskEmailForLogs(toEmail);
  console.info(`${LOG_PREFIX} send_attempt`, JSON.stringify({ to: masked }));

  const r = await sendEmailViaResend({
    from,
    to: [toEmail],
    subject: built.subject,
    text: built.text,
    html: built.html,
  });

  if (r.ok) {
    console.info(`${LOG_PREFIX} send_ok`, JSON.stringify({ to: masked, httpStatus: r.status }));
    return { ok: true, resendId: r.id, httpStatus: r.status };
  }
  console.error(`${LOG_PREFIX} send_failed`, JSON.stringify({ to: masked, httpStatus: r.status }));
  return { ok: false, httpStatus: r.status, message: r.message };
}

/** Best-effort security notice after password change — never includes passwords or tokens. */
export async function sendPasswordChangedSecurityNotice(params: {
  toEmail: string;
  siteOrigin?: string;
}): Promise<SendPasswordResetEmailResult | { ok: true; skipped: "resend_not_configured" }> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { ok: true, skipped: "resend_not_configured" };
  }

  // Always use the canonical production origin for links + logo so preview
  // deployments and FIRE_NEPAL_LOGO_URL apex redirects cannot break the image.
  const built = buildPasswordChangedSecurityEmail({
    toEmail: params.toEmail,
    changedAtIso: new Date().toISOString(),
    logoUrl: FIRE_NEPAL_PASSWORD_CHANGED_LOGO_URL,
    signInUrl: `${FIRE_NEPAL_CANONICAL_ORIGIN}/login`,
  });
  const masked = maskEmailForLogs(params.toEmail);
  console.info(`${LOG_PREFIX} security_notice_attempt`, JSON.stringify({ to: masked }));

  const r = await sendEmailViaResend({
    from: resolveResendFromAddress(),
    to: [params.toEmail],
    subject: built.subject,
    text: built.text,
    html: built.html,
  });

  if (r.ok) {
    console.info(`${LOG_PREFIX} security_notice_ok`, JSON.stringify({ to: masked, httpStatus: r.status }));
    return { ok: true, resendId: r.id, httpStatus: r.status };
  }
  console.error(`${LOG_PREFIX} security_notice_failed`, JSON.stringify({ to: masked, httpStatus: r.status }));
  return { ok: false, httpStatus: r.status, message: r.message };
}
