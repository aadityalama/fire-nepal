/**
 * Branded FIRE Nepal password recovery email content.
 *
 * - Supabase Auth (production): paste `buildSupabaseRecoveryEmailHtml()` into
 *   Authentication → Email Templates → Reset password. GoTrue sends via custom SMTP (Resend).
 * - Legacy Resend path: `buildLegacyPasswordResetOtpEmail()` for local/dev OTP only.
 * - Security notice: `buildPasswordChangedSecurityEmail()` after a successful reset.
 *
 * Never log {{ .Token }}, OTP digits, ConfirmationURL, or raw tokens.
 */

import { FIRE_NEPAL_CANONICAL_ORIGIN } from "@/lib/brand/site-seo";
import {
  FIRE_NEPAL_EMAIL_CONTACT,
  resolveApprovalEmailLogoUrl,
} from "@/lib/membership-approval-email/email-templates";
import { PASSWORD_RECOVERY_OTP_TARGET_MINUTES } from "@/lib/auth/password-recovery";

const BRAND = {
  accent: "#A3E635",
  accentSoft: "#7CFFB3",
  bg: "#04120d",
  text: "#e4e4e7",
  muted: "#a1a1aa",
  soft: "#bbf7d0",
  lime: "#BEF264",
  rose: "#fda4af",
};

export const SUPABASE_RECOVERY_EMAIL_SUBJECT = "Reset your FIRE Nepal password";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function brandedFooterHtml(logoUrl: string): string {
  const c = FIRE_NEPAL_EMAIL_CONTACT;
  const contactUrl = `${c.websiteUrl}${c.contactPath}`;
  return `<tr><td style="padding:28px 24px;background:#031710;color:${BRAND.soft};text-align:center;border-top:1px solid rgba(187,247,208,0.18);">
<img src="${escapeHtml(logoUrl)}" width="64" height="64" alt="FIRE Nepal logo" style="display:block;margin:0 auto 14px;width:64px;height:64px;border:0;border-radius:16px;object-fit:contain;background:#052116;"/>
<p style="margin:0;font-size:18px;font-weight:950;color:#ffffff;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">${escapeHtml(c.brandName)}</p>
<p style="margin:6px 0 16px;font-size:12px;font-weight:800;letter-spacing:0.04em;color:${BRAND.soft};font-family:system-ui,-apple-system,Segoe UI,sans-serif;">${escapeHtml(c.tagline)}</p>
<p style="margin:0 0 6px;font-size:11px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:#6ee7b7;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">Official website</p>
<a href="${escapeHtml(c.websiteUrl)}" style="color:${BRAND.accentSoft};font-size:14px;font-weight:900;text-decoration:none;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">${escapeHtml(c.websiteLabel)}</a>
<p style="margin:16px 0 6px;font-size:11px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:#6ee7b7;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">Contact</p>
<a href="mailto:${escapeHtml(c.supportEmail)}" style="color:${BRAND.accentSoft};font-size:14px;font-weight:900;text-decoration:none;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">${escapeHtml(c.supportEmail)}</a>
<p style="margin:10px 0 0;">
<a href="${escapeHtml(contactUrl)}" style="color:#a7f3d0;font-size:13px;font-weight:800;text-decoration:underline;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">Support / Contact</a>
</p>
<p style="margin:20px 0 0;font-size:11px;font-weight:700;color:#86efac;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">${escapeHtml(c.copyright)}</p>
</td></tr>`;
}

/**
 * GoTrue “Reset password” HTML. Uses Supabase template variables (not interpolated by this app).
 * Keep in sync with docs/email-templates/supabase-password-recovery.html.
 *
 * Personalization: signup stores `user_metadata.name` (`data.name`); also accepts `full_name`.
 * Greeting falls back to “Namaste!” via Go `if` / `else if` / `else`.
 */
export function buildSupabaseRecoveryEmailHtml(params?: {
  logoUrl?: string;
  expiresMinutes?: number;
}): string {
  const logoUrl = params?.logoUrl ?? resolveApprovalEmailLogoUrl(FIRE_NEPAL_CANONICAL_ORIGIN);
  const expiresMinutes = params?.expiresMinutes ?? PASSWORD_RECOVERY_OTP_TARGET_MINUTES;
  const subject = SUPABASE_RECOVERY_EMAIL_SUBJECT;
  const greeting =
    "{{ if .Data.name }}Namaste, {{ .Data.name }}!{{ else if .Data.full_name }}Namaste, {{ .Data.full_name }}!{{ else }}Namaste!{{ end }}";

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<meta http-equiv="X-UA-Compatible" content="IE=edge"/>
<meta name="x-apple-disable-message-reformatting"/>
<title>${escapeHtml(subject)}</title>
<style type="text/css">
@media only screen and (max-width:640px){
  .fn-shell{width:100%!important;max-width:100%!important;}
  .fn-pad{padding:22px 18px!important;}
  .fn-cta{display:block!important;width:100%!important;box-sizing:border-box!important;text-align:center!important;}
  .fn-otp{font-size:28px!important;letter-spacing:0.18em!important;}
}
</style>
</head>
<body style="margin:0;padding:0;background-color:#020806;width:100%;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;background-color:#020806;">
<tr><td align="center" style="padding:28px 12px;">
<table class="fn-shell" role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;width:100%;max-width:600px;background-color:${BRAND.bg};border:1px solid #2f5d3f;border-radius:18px;overflow:hidden;">
<tr><td class="fn-pad" bgcolor="#0a3d28" style="padding:28px 28px 24px;background-color:#0a3d28;border-bottom:1px solid #3f7a52;">
<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:${BRAND.soft};font-weight:800;">FIRE Nepal</p>
<h1 style="margin:12px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:28px;line-height:1.2;font-weight:900;color:#ffffff;">Password Reset Request</h1>
<p style="margin:12px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:${BRAND.soft};">${greeting}</p>
<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#a7f3d0;">We received a request to reset the password for your FIRE Nepal account. Use the verification code or the secure button below.</p>
</td></tr>
<tr><td class="fn-pad" bgcolor="#04120d" style="padding:28px;background-color:${BRAND.bg};font-family:Arial,Helvetica,sans-serif;">
<p style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:${BRAND.accent};">Six-digit verification code</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;"><tr>
<td align="center" bgcolor="#052116" style="padding:18px 16px;background-color:#052116;border:1px solid #3f7a52;border-radius:14px;">
<p class="fn-otp" style="margin:0;font-family:Consolas,'Courier New',monospace;font-size:34px;line-height:1.2;font-weight:900;letter-spacing:0.28em;color:${BRAND.lime};">{{ .Token }}</p>
</td></tr></table>
<p style="margin:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.6;color:${BRAND.muted};">Enter this code on the FIRE Nepal reset page. This code and reset link expire according to your project’s <strong style="color:${BRAND.soft};">Email OTP expiration</strong> setting in Supabase Auth (recommended: <strong style="color:${BRAND.soft};">${expiresMinutes} minutes / ${expiresMinutes * 60} seconds</strong>).</p>
<p style="margin:26px 0 14px;font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:${BRAND.accent};">Or continue with the secure link</p>
<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;"><tr>
<td align="center" bgcolor="#10b981" style="border-radius:12px;background-color:#10b981;">
<a class="fn-cta" href="{{ .ConfirmationURL }}" style="display:inline-block;padding:14px 24px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:900;line-height:1.2;color:#052e16;text-decoration:none;border-radius:12px;background-color:#10b981;">Reset My Password</a>
</td></tr></table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;margin-top:28px;"><tr>
<td bgcolor="#3f1218" style="padding:14px 16px;background-color:#3f1218;border:1px solid #9f1239;border-radius:12px;">
<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.55;color:${BRAND.rose};font-weight:700;">Security warning: Never share this OTP or forward this email. FIRE Nepal staff will never ask for your verification code. If you did not request a password reset, ignore this message — your password will stay the same.</p>
</td></tr></table>
</td></tr>
<tr><td class="fn-pad" bgcolor="#031710" align="center" style="padding:28px 24px;background-color:#031710;border-top:1px solid #2f5d3f;text-align:center;">
<img src="${escapeHtml(logoUrl)}" width="72" height="72" alt="FIRE Nepal logo" style="display:block;margin:0 auto 14px;width:72px;height:72px;border:0;border-radius:16px;background-color:#052116;"/>
<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:18px;font-weight:900;color:#ffffff;">FIRE Nepal</p>
<p style="margin:8px 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.04em;color:${BRAND.soft};">Financial Independence • Retire Early</p>
<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:11px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:#6ee7b7;">Official website</p>
<a href="https://www.firenepal.com" style="font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:900;color:${BRAND.accentSoft};text-decoration:none;">www.firenepal.com</a>
<p style="margin:16px 0 6px;font-family:Arial,Helvetica,sans-serif;font-size:11px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:#6ee7b7;">Support</p>
<a href="mailto:support@firenepal.com" style="font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:900;color:${BRAND.accentSoft};text-decoration:none;">support@firenepal.com</a>
<p style="margin:20px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;font-weight:700;color:#86efac;">© FIRE Nepal. All rights reserved.</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

export function buildSupabaseRecoveryEmailText(expiresMinutes = PASSWORD_RECOVERY_OTP_TARGET_MINUTES): string {
  return [
    "FIRE Nepal — Password Reset Request",
    "",
    "{{ if .Data.name }}Namaste, {{ .Data.name }}!{{ else if .Data.full_name }}Namaste, {{ .Data.full_name }}!{{ else }}Namaste!{{ end }}",
    "",
    "Your six-digit verification code is: {{ .Token }}",
    "",
    `This code and reset link expire according to your Email OTP expiration setting (recommended: ${expiresMinutes} minutes / ${expiresMinutes * 60} seconds).`,
    "",
    "Or open this secure reset link:",
    "{{ .ConfirmationURL }}",
    "",
    "Security warning: Never share this OTP. If you did not request a reset, ignore this email.",
    "",
    "— FIRE Nepal",
    "Financial Independence • Retire Early",
    "www.firenepal.com",
    "support@firenepal.com",
  ].join("\n");
}

export function buildLegacyPasswordResetOtpEmail(params: {
  otp: string;
  expiresInMinutes: number;
  logoUrl?: string;
  resetPageUrl?: string;
}): { subject: string; html: string; text: string } {
  const logoUrl = params.logoUrl ?? resolveApprovalEmailLogoUrl(FIRE_NEPAL_CANONICAL_ORIGIN);
  const otp = params.otp.replace(/\D/g, "").slice(0, 6);
  const minutes = Math.max(1, Math.round(params.expiresInMinutes));
  const subject = `${otp} is your FIRE Nepal password reset code`;
  const resetHint = params.resetPageUrl
    ? `Open ${params.resetPageUrl} and enter the code.`
    : "Open the FIRE Nepal reset page and enter the code.";

  const text = [
    "Hi,",
    "",
    `Your FIRE Nepal password reset code is: ${otp}`,
    "",
    `This code expires in ${minutes} minutes.`,
    resetHint,
    "",
    "If you did not request a reset, you can ignore this email.",
    "",
    "— FIRE Nepal",
  ].join("\n");

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;background:#020806;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:${BRAND.text};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:linear-gradient(160deg,#020806 0%,#031710 45%,#052116 100%);padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:${BRAND.bg};border-radius:18px;border:1px solid rgba(163,230,53,0.18);overflow:hidden;">
<tr><td style="padding:26px 28px;border-bottom:1px solid rgba(163,230,53,0.28);background:linear-gradient(135deg,#052116 0%,#0a3d28 55%,#14532d 100%);">
<img src="${escapeHtml(logoUrl)}" width="56" height="56" alt="FIRE Nepal" style="display:block;width:56px;height:56px;border:0;border-radius:14px;object-fit:contain;background:#031710;"/>
<p style="margin:14px 0 0;font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:${BRAND.soft};font-weight:800;">FIRE Nepal</p>
<h1 style="margin:10px 0 0;font-size:26px;line-height:1.2;font-weight:900;color:#fff;">Password Reset Request</h1>
</td></tr>
<tr><td style="padding:28px;">
<p style="margin:0 0 12px;font-size:12px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:${BRAND.accent};">Six-digit verification code</p>
<p style="margin:0 0 8px;font-size:32px;font-weight:950;letter-spacing:0.28em;color:${BRAND.lime};font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${escapeHtml(otp)}</p>
<p style="margin:0 0 22px;font-size:13px;color:${BRAND.muted};">Expires in ${minutes} minutes.</p>
${
  params.resetPageUrl
    ? `<p style="margin:0 0 22px;"><a href="${escapeHtml(params.resetPageUrl)}" style="display:inline-block;background:linear-gradient(90deg,#10b981,#a3e635);color:#052e16;font-size:15px;font-weight:950;text-decoration:none;padding:14px 22px;border-radius:12px;">Reset Password</a></p>`
    : ""
}
<div style="padding:14px 16px;border-radius:12px;border:1px solid rgba(251,113,133,0.35);background:rgba(127,29,29,0.25);">
<p style="margin:0;font-size:13px;line-height:1.55;color:${BRAND.rose};font-weight:700;">Security warning: If you did not request this, ignore this email.</p>
</div>
</td></tr>
${brandedFooterHtml(logoUrl)}
</table>
</td></tr>
</table>
</body></html>`;

  return { subject, html, text };
}

export function buildPasswordChangedSecurityEmail(params: {
  toEmail: string;
  changedAtIso?: string;
  logoUrl?: string;
  signInUrl?: string;
}): { subject: string; html: string; text: string } {
  // Prefer an explicit absolute www logo. Do not fall back to FIRE_NEPAL_LOGO_URL /
  // preview origins — those can 307 (apex) or SSO-gate and break email clients.
  const logoUrl = params.logoUrl ?? `${FIRE_NEPAL_CANONICAL_ORIGIN}/email-logo.png`;
  const signInUrl = params.signInUrl ?? `${FIRE_NEPAL_CANONICAL_ORIGIN}/login`;
  const when = params.changedAtIso
    ? new Intl.DateTimeFormat("en", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Kathmandu",
      }).format(new Date(params.changedAtIso))
    : "just now";
  const subject = "Your FIRE Nepal password was changed";

  const text = [
    "FIRE Nepal security notice",
    "",
    `The password for ${params.toEmail} was changed (${when}, Asia/Kathmandu).`,
    "",
    "If this was you, no action is needed.",
    "If you did not change your password, reset it immediately and contact support@firenepal.com.",
    "",
    `Sign in: ${signInUrl}`,
    "",
    "— FIRE Nepal",
  ].join("\n");

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;background:#020806;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:${BRAND.text};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#020806;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="600" style="max-width:600px;width:100%;background:${BRAND.bg};border-radius:18px;border:1px solid rgba(163,230,53,0.18);overflow:hidden;">
<tr><td style="padding:26px 28px;background:linear-gradient(135deg,#052116 0%,#0a3d28 55%,#14532d 100%);">
<img src="${escapeHtml(logoUrl)}" width="56" height="56" alt="FIRE Nepal" style="display:block;width:56px;height:56px;border:0;border-radius:14px;"/>
<h1 style="margin:14px 0 0;font-size:24px;font-weight:900;color:#fff;">Password changed</h1>
<p style="margin:10px 0 0;font-size:14px;color:${BRAND.soft};">Security notification — no passwords or codes are included in this message.</p>
</td></tr>
<tr><td style="padding:28px;">
<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:${BRAND.text};">The password for <strong style="color:#fff;">${escapeHtml(params.toEmail)}</strong> was changed on <strong style="color:${BRAND.lime};">${escapeHtml(when)}</strong> (Asia/Kathmandu).</p>
<p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:${BRAND.muted};">If this was you, you can ignore this notice. If you did not make this change, reset your password immediately and contact support.</p>
<a href="${escapeHtml(signInUrl)}" style="display:inline-block;background:linear-gradient(90deg,#10b981,#a3e635);color:#052e16;font-size:14px;font-weight:950;text-decoration:none;padding:12px 18px;border-radius:12px;">Go to sign in</a>
</td></tr>
${brandedFooterHtml(logoUrl)}
</table>
</td></tr>
</table>
</body></html>`;

  return { subject, html, text };
}
