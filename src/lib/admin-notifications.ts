import type { SupabaseClient, User } from "@supabase/supabase-js";
import {
  __resetAdminNewUserEmailDedupeForTests,
  notifyAdminNewUserRegistration,
  notifyRegistrationEmails,
  scheduleAdminNotification,
} from "@/lib/admin-new-user-email/outbox";
import { isResendApiKeyConfigured, resolveResendFromAddress, sendEmailViaResend } from "@/lib/resend-api";
import type { Database } from "@/types/supabase-database";

const LOG_PREFIX = "[FIRE Nepal admin-notify]";

type ServiceSb = SupabaseClient<Database>;

export {
  scheduleAdminNotification,
  __resetAdminNewUserEmailDedupeForTests,
  notifyRegistrationEmails,
};

/** Server-only: never log, return in API JSON, or ship to the client. */
function readAdminNotificationEmail(): string | null {
  const v = process.env.ADMIN_NOTIFICATION_EMAIL?.trim();
  if (!v || !v.includes("@")) return null;
  return v;
}

function redactEmailLikeSubstrings(s: string): string {
  return s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted]");
}

function safeLogDetail(s: string, maxLen: number): string {
  return redactEmailLikeSubstrings(s).slice(0, maxLen);
}

export type SendAdminNewUserEmailParams = {
  name: string;
  email: string;
  userId: string;
  registeredAtIso: string;
  admin?: ServiceSb | null;
  authUser?: User | null;
  registrationMethod?: string;
  legacyVerified?: boolean;
  /** When true, also enqueue/process the user welcome email (default true). */
  includeWelcome?: boolean;
  /** Auth callback / login-safe: process existing outbox only (no new historical rows). */
  processExistingOnly?: boolean;
  /** Skip brief FIRE Nepal ID poll when the caller already waited. */
  skipIdWait?: boolean;
};

export type SendAdminNewUserEmailResult = {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  welcome?: { ok: boolean; skipped?: boolean; reason?: string };
};

/**
 * Enqueues admin (+ welcome by default) registration notifications.
 * Idempotent per notification type. Never throws.
 */
export async function sendAdminNewUserEmail(params: SendAdminNewUserEmailParams): Promise<SendAdminNewUserEmailResult> {
  if (params.includeWelcome === false) {
    return notifyAdminNewUserRegistration({
      admin: params.admin,
      userId: params.userId,
      email: params.email,
      authUser: params.authUser,
      registrationMethod: params.registrationMethod,
      legacyVerified: params.legacyVerified,
      legacyName: params.name,
      processExistingOnly: params.processExistingOnly,
      skipIdWait: params.skipIdWait,
    });
  }

  const dual = await notifyRegistrationEmails({
    admin: params.admin,
    userId: params.userId,
    email: params.email,
    authUser: params.authUser,
    registrationMethod: params.registrationMethod,
    legacyVerified: params.legacyVerified,
    legacyName: params.name,
    processExistingOnly: params.processExistingOnly,
    skipIdWait: params.skipIdWait,
  });

  return {
    ok: dual.admin?.ok ?? dual.ok,
    skipped: dual.admin?.skipped,
    reason: dual.admin?.reason ?? dual.reason,
    welcome: dual.welcome,
  };
}

export async function sendAdminMembershipRequestEmail(params: {
  name: string;
  email: string;
  planLabel: string;
  amountNpr: number;
  submittedAtIso: string;
  paymentProofUrl: string;
  adminReviewUrl: string;
}): Promise<void> {
  const to = readAdminNotificationEmail();
  if (!to) {
    console.info(LOG_PREFIX, JSON.stringify({ event: "skip_membership_request", reason: "recipient_not_configured" }));
    return;
  }

  if (!isResendApiKeyConfigured()) {
    console.info(LOG_PREFIX, JSON.stringify({ event: "skip_membership_request", reason: "resend_not_configured" }));
    return;
  }

  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase();
  if (vercelEnv && vercelEnv !== "production") {
    console.info(
      LOG_PREFIX,
      JSON.stringify({ event: "skip_membership_request", reason: `non_production_env:${vercelEnv}` }),
    );
    return;
  }

  const { name, email, planLabel, amountNpr, submittedAtIso, paymentProofUrl, adminReviewUrl } = params;
  const subject = "💰 New Membership Purchase Request";
  const amountStr = `${amountNpr.toLocaleString("en-NP")} NPR`;

  const text = [
    "A membership payment request was submitted.",
    "",
    `Name: ${name}`,
    `Email: ${email}`,
    `Plan: ${planLabel}`,
    `Amount: ${amountStr}`,
    `Submitted time: ${submittedAtIso}`,
    `Payment proof URL: ${paymentProofUrl}`,
    "",
    `Review queue: ${adminReviewUrl}`,
  ].join("\n");

  function escapeHtml(s: string): string {
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  const html = `
    <p>A membership payment request was submitted.</p>
    <ul>
      <li><strong>Name:</strong> ${escapeHtml(name)}</li>
      <li><strong>Email:</strong> ${escapeHtml(email)}</li>
      <li><strong>Plan:</strong> ${escapeHtml(planLabel)}</li>
      <li><strong>Amount:</strong> ${escapeHtml(amountStr)}</li>
      <li><strong>Submitted time:</strong> ${escapeHtml(submittedAtIso)}</li>
      <li><strong>Payment proof URL:</strong> ${
        paymentProofUrl.startsWith("http://") || paymentProofUrl.startsWith("https://")
          ? `<a href="${encodeURI(paymentProofUrl)}">Open proof</a>`
          : `<span>${escapeHtml(paymentProofUrl)}</span>`
      }</li>
    </ul>
    <p><a href="${encodeURI(adminReviewUrl)}">Open admin membership requests</a></p>
  `.trim();

  const r = await sendEmailViaResend({
    from: resolveResendFromAddress(),
    to: [to],
    subject,
    html,
    text,
  });

  if (!r.ok) {
    console.error(
      LOG_PREFIX,
      JSON.stringify({
        event: "membership_request_email_failed",
        status: r.status,
        message: safeLogDetail(r.message, 500),
      }),
    );
  } else {
    console.info(
      LOG_PREFIX,
      JSON.stringify({ event: "membership_request_email_sent", status: r.status, resendId: r.id ?? null }),
    );
  }
}
