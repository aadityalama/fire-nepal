import { FIRE_NEPAL_CANONICAL_ORIGIN, getSiteOrigin } from "@/lib/brand/site-seo";
import {
  FIRE_NEPAL_EMAIL_CONTACT,
  resolveApprovalEmailLogoUrl,
} from "@/lib/membership-approval-email/email-templates";
import type { CommunityGrowthStats } from "@/lib/admin-new-user-email/community-stats";

const BRAND = {
  accent: "#A3E635",
  accentSoft: "#7CFFB3",
  bg: "#04120d",
  card: "#052116",
  text: "#e4e4e7",
  muted: "#a1a1aa",
  soft: "#bbf7d0",
  lime: "#BEF264",
};

export type AdminNewUserEmailInput = {
  fullName: string;
  fireNepalId: string;
  email: string;
  membershipPlanLabel: string;
  registrationDate: string;
  registrationTimeWithTz: string;
  emailVerificationStatus: string;
  registrationMethod: string;
  memberDetailsUrl: string;
  adminDashboardUrl: string;
  logoUrl: string;
  communityStats: CommunityGrowthStats;
  /** When true, subject/body are marked as non-production test delivery. */
  testDelivery?: boolean;
};

export function adminPanelUrl(siteOrigin?: string): string {
  const origin = (siteOrigin || getSiteOrigin() || FIRE_NEPAL_CANONICAL_ORIGIN).replace(/\/+$/, "");
  return `${origin}/admin`;
}

export function adminMemberDetailsUrl(userId: string, siteOrigin?: string): string {
  const origin = (siteOrigin || getSiteOrigin() || FIRE_NEPAL_CANONICAL_ORIGIN).replace(/\/+$/, "");
  const id = encodeURIComponent(userId.trim());
  return `${origin}/admin/members/${id}`;
}

export function formatRegistrationDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: "Asia/Kathmandu",
  }).format(d);
}

export function formatRegistrationTimeWithTz(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const time = new Intl.DateTimeFormat("en", {
    timeStyle: "short",
    timeZone: "Asia/Kathmandu",
  }).format(d);
  return `${time} (Asia/Kathmandu)`;
}

/** @deprecated Prefer formatRegistrationDate + formatRegistrationTimeWithTz. */
export function formatRegistrationDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kathmandu",
  }).format(d);
}

export function resolveAdminNewUserLogoUrl(siteOrigin?: string): string {
  return resolveApprovalEmailLogoUrl(siteOrigin);
}

export function buildAdminNewUserEmailSubject(fullName: string, fireNepalId: string, testDelivery = false): string {
  const name = fullName.trim() || "New Member";
  const id = fireNepalId.trim() || "Pending ID";
  const base = `🎉 New Member Joined FIRE Nepal | ${name} | ${id}`;
  return testDelivery ? `[TEST] ${base}` : base;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function detailRow(label: string, valueHtml: string): string {
  return `<tr>
<td style="padding:11px 14px;background:rgba(255,255,255,0.04);border-radius:10px;font-size:13px;color:${BRAND.muted};width:42%;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">${escapeHtml(label)}</td>
<td style="padding:11px 14px;background:rgba(255,255,255,0.04);border-radius:10px;font-size:14px;font-weight:800;color:#fff;text-align:right;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">${valueHtml}</td>
</tr>`;
}

function statCell(label: string, value: number | string): string {
  return `<td align="center" style="padding:12px 8px;width:33%;">
<p style="margin:0;font-size:20px;font-weight:950;color:${BRAND.lime};font-family:system-ui,-apple-system,Segoe UI,sans-serif;">${escapeHtml(String(value))}</p>
<p style="margin:6px 0 0;font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:${BRAND.soft};font-family:system-ui,-apple-system,Segoe UI,sans-serif;">${escapeHtml(label)}</p>
</td>`;
}

function brandedFooter(logoUrl: string): string {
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
 * Premium branded admin alert for a newly registered FIRE Nepal member.
 * Never include passwords, OTPs, tokens, or financial secrets.
 */
export function buildAdminNewUserEmail(input: AdminNewUserEmailInput): {
  subject: string;
  html: string;
  text: string;
} {
  const fullName = input.fullName.trim() || "—";
  const fireNepalId = input.fireNepalId.trim() || "—";
  const email = input.email.trim() || "—";
  const plan = input.membershipPlanLabel.trim() || "—";
  const regDate = input.registrationDate.trim() || "—";
  const regTime = input.registrationTimeWithTz.trim() || "—";
  const verification = input.emailVerificationStatus.trim() || "—";
  const method = input.registrationMethod.trim() || "—";
  const stats = input.communityStats;
  const subject = buildAdminNewUserEmailSubject(fullName === "—" ? "New Member" : fullName, fireNepalId === "—" ? "Pending ID" : fireNepalId, Boolean(input.testDelivery));
  const contactUrl = `${FIRE_NEPAL_EMAIL_CONTACT.websiteUrl}${FIRE_NEPAL_EMAIL_CONTACT.contactPath}`;
  const testBanner = input.testDelivery
    ? `<p style="margin:0 0 16px;padding:10px 12px;border-radius:10px;background:rgba(163,230,53,0.12);border:1px solid rgba(163,230,53,0.35);color:${BRAND.lime};font-size:12px;font-weight:800;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">TEST DELIVERY — non-production environment. Production admin inbox was not used.</p>`
    : "";

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<meta http-equiv="X-UA-Compatible" content="IE=edge"/>
<title>${escapeHtml(subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
@media only screen and (max-width:640px){
  .fn-shell{width:100%!important;}
  .fn-pad{padding:22px 18px!important;}
  .fn-cta{display:block!important;width:100%!important;box-sizing:border-box!important;text-align:center!important;margin:0 0 10px!important;}
  .fn-stat{display:block!important;width:100%!important;}
}
</style>
</head>
<body style="margin:0;background:#020806;font-family:Georgia,'Times New Roman',serif;color:${BRAND.text};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:linear-gradient(160deg,#020806 0%,#031710 45%,#052116 100%);padding:24px 12px;">
<tr><td align="center">
<table class="fn-shell" role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:${BRAND.bg};border-radius:18px;border:1px solid rgba(163,230,53,0.18);overflow:hidden;">
<tr><td class="fn-pad" style="padding:26px 28px;border-bottom:1px solid rgba(163,230,53,0.28);background:linear-gradient(135deg,#052116 0%,#0a3d28 55%,#14532d 100%);">
<img src="${escapeHtml(input.logoUrl)}" width="56" height="56" alt="FIRE Nepal" style="display:block;width:56px;height:56px;border:0;border-radius:14px;object-fit:contain;background:#031710;"/>
<p style="margin:14px 0 0;font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:${BRAND.soft};font-weight:800;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">FIRE Nepal</p>
<h1 style="margin:10px 0 0;font-size:26px;line-height:1.2;font-weight:900;color:#fff;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">New Member Joined</h1>
<p style="margin:10px 0 0;font-size:14px;line-height:1.5;color:${BRAND.soft};font-family:system-ui,-apple-system,Segoe UI,sans-serif;">A new member completed registration and received a FIRE Nepal ID.</p>
</td></tr>
<tr><td class="fn-pad" style="padding:28px 28px 8px;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">
${testBanner}
<p style="margin:0 0 12px;font-size:12px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:${BRAND.accent};">New Member</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:0 8px;">
${detailRow("Full name", escapeHtml(fullName))}
${detailRow("FIRE Nepal ID", `<code style="font-size:13px;font-weight:800;color:${BRAND.lime};">${escapeHtml(fireNepalId)}</code>`)}
${detailRow("Email address", escapeHtml(email))}
${detailRow("Membership plan", escapeHtml(plan))}
${detailRow("Registration date", escapeHtml(regDate))}
${detailRow("Registration time", escapeHtml(regTime))}
${detailRow("Email verification", escapeHtml(verification))}
${detailRow("Registration method", escapeHtml(method))}
</table>

<p style="margin:28px 0 12px;font-size:12px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:${BRAND.accent};">Community Growth Overview</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:rgba(163,230,53,0.06);border:1px solid rgba(163,230,53,0.2);border-radius:14px;">
<tr>
${statCell("Total members", stats.totalRegisteredMembers)}
${statCell("New today", stats.newMembersToday)}
${statCell("New this month", stats.newMembersThisMonth)}
</tr>
<tr>
${statCell("Free", stats.totalFreeMembers)}
${statCell("Premium", stats.totalPremiumMembers)}
${statCell("Elite", stats.totalEliteMembers)}
</tr>
</table>

<p style="margin:28px 0 12px;font-size:12px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:${BRAND.accent};">Admin Actions</p>
<p style="margin:0 0 8px;">
<a class="fn-cta" href="${escapeHtml(input.memberDetailsUrl)}" style="display:inline-block;padding:14px 22px;border-radius:12px;background:linear-gradient(135deg,#65A30D,#A3E635);color:#052e16;font-weight:900;text-decoration:none;font-size:14px;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">View Member Details</a>
</p>
<p style="margin:0 0 8px;">
<a class="fn-cta" href="${escapeHtml(input.adminDashboardUrl)}" style="display:inline-block;padding:14px 22px;border-radius:12px;background:transparent;border:2px solid ${BRAND.accentSoft};color:${BRAND.accentSoft};font-weight:900;text-decoration:none;font-size:14px;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">Open Admin Dashboard</a>
</p>
<p style="margin:18px 0 0;font-size:12px;line-height:1.55;color:${BRAND.muted};">Both links require an authenticated FIRE Nepal admin session. Private member details are never exposed on public URLs.</p>
<p style="margin:20px 0 0;font-size:11px;color:${BRAND.muted};">This is an automated notification. Please do not reply to this email.</p>
</td></tr>
${brandedFooter(input.logoUrl)}
</table>
</td></tr></table>
</body></html>`;

  const text = [
    input.testDelivery ? "TEST DELIVERY — non-production environment." : null,
    "New Member Joined — FIRE Nepal",
    "",
    "New Member:",
    `• Full name: ${fullName}`,
    `• FIRE Nepal ID: ${fireNepalId}`,
    `• Email address: ${email}`,
    `• Membership plan: ${plan}`,
    `• Registration date: ${regDate}`,
    `• Registration time: ${regTime}`,
    `• Email verification: ${verification}`,
    `• Registration method: ${method}`,
    "",
    "Community Growth Overview:",
    `• Total registered members: ${stats.totalRegisteredMembers}`,
    `• New members today: ${stats.newMembersToday}`,
    `• New members this month: ${stats.newMembersThisMonth}`,
    `• Total Free members: ${stats.totalFreeMembers}`,
    `• Total Premium members: ${stats.totalPremiumMembers}`,
    `• Total Elite members: ${stats.totalEliteMembers}`,
    "",
    "Admin Actions:",
    `• View Member Details: ${input.memberDetailsUrl}`,
    `• Open Admin Dashboard: ${input.adminDashboardUrl}`,
    "",
    "Both links require an authenticated admin session.",
    "",
    FIRE_NEPAL_EMAIL_CONTACT.brandName,
    `Website: ${FIRE_NEPAL_EMAIL_CONTACT.websiteUrl}`,
    `Support: ${FIRE_NEPAL_EMAIL_CONTACT.supportEmail}`,
    `Contact: ${contactUrl}`,
    FIRE_NEPAL_EMAIL_CONTACT.copyright,
  ]
    .filter((line) => line != null)
    .join("\n");

  return { subject, html, text };
}

/** Legacy subject constant kept for older tests / docs references. */
export const ADMIN_NEW_USER_EMAIL_SUBJECT = "🎉 New Member Joined FIRE Nepal";
