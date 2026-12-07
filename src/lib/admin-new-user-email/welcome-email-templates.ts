import { FIRE_NEPAL_CANONICAL_ORIGIN, getSiteOrigin } from "@/lib/brand/site-seo";
import {
  FIRE_NEPAL_EMAIL_CONTACT,
  resolveApprovalEmailLogoUrl,
} from "@/lib/membership-approval-email/email-templates";

const BRAND = {
  accent: "#A3E635",
  accentSoft: "#7CFFB3",
  bg: "#04120d",
  text: "#e4e4e7",
  muted: "#a1a1aa",
  soft: "#bbf7d0",
  lime: "#BEF264",
};

export const USER_WELCOME_EMAIL_SUBJECT =
  "🎉 Welcome to FIRE Nepal | Your Financial Freedom Journey Begins!";

export type WelcomeFeatureTier = "Free" | "Premium" | "Elite";

export type WelcomeFeatureRow = {
  name: string;
  hrefPath: string;
  tiers: WelcomeFeatureTier[];
};

export type WelcomeEmailInput = {
  fullName: string;
  fireNepalId: string;
  membershipPlanLabel: string;
  membershipStatusLabel: string;
  memberSinceDate: string;
  logoUrl: string;
  startJourneyUrl: string;
  membershipPlansUrl: string;
  supportUrl: string;
  profileUrl: string;
  incomeUrl: string;
  budgetUrl: string;
  goalsUrl: string;
  fireJourneyUrl: string;
  features: WelcomeFeatureRow[];
  siteOrigin: string;
  testDelivery?: boolean;
};

export function resolveWelcomeLogoUrl(siteOrigin?: string): string {
  return resolveApprovalEmailLogoUrl(siteOrigin);
}

export function welcomeAppUrl(path: string, siteOrigin?: string): string {
  const origin = (siteOrigin || getSiteOrigin() || FIRE_NEPAL_CANONICAL_ORIGIN).replace(/\/+$/, "");
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${origin}${normalized}`;
}

/** Verified in-app routes used by the welcome email CTAs and feature links. */
export const WELCOME_EMAIL_ROUTES = {
  startJourney: "/onboarding",
  membershipPlans: "/dashboard/membership",
  support: "/contact",
  profile: "/dashboard/profile",
  income: "/cashflow-dashboard",
  budget: "/budget",
  goals: "/goals",
  fireJourney: "/fire-planning",
  expense: "/expense-dashboard",
  emergencyFund: "/emergency-fund",
  investment: "/investment",
  returnToNepal: "/return-to-nepal",
  insurance: "/insurance",
  smartReminders: "/smart-reminders",
  fireAi: "/fire-ai",
  fireBiz: "/fire-biz",
  family: "/family",
} as const;

export function buildWelcomeFeatureCatalog(): WelcomeFeatureRow[] {
  return [
    { name: "Income & Expense Management", hrefPath: WELCOME_EMAIL_ROUTES.expense, tiers: ["Free", "Premium", "Elite"] },
    { name: "Budget Planner", hrefPath: WELCOME_EMAIL_ROUTES.budget, tiers: ["Free", "Premium", "Elite"] },
    { name: "Saving Goals", hrefPath: WELCOME_EMAIL_ROUTES.goals, tiers: ["Free", "Premium", "Elite"] },
    { name: "Emergency Fund", hrefPath: WELCOME_EMAIL_ROUTES.emergencyFund, tiers: ["Free", "Premium", "Elite"] },
    { name: "Investment & Wealth Tracking", hrefPath: WELCOME_EMAIL_ROUTES.investment, tiers: ["Premium", "Elite"] },
    { name: "FIRE Journey", hrefPath: WELCOME_EMAIL_ROUTES.fireJourney, tiers: ["Free", "Premium", "Elite"] },
    { name: "Return to Nepal Planner", hrefPath: WELCOME_EMAIL_ROUTES.returnToNepal, tiers: ["Elite"] },
    { name: "Insurance & Family Financial Protection", hrefPath: WELCOME_EMAIL_ROUTES.insurance, tiers: ["Premium", "Elite"] },
    { name: "Smart Family Reminders", hrefPath: WELCOME_EMAIL_ROUTES.smartReminders, tiers: ["Elite"] },
    { name: "FIRE AI Assistant", hrefPath: WELCOME_EMAIL_ROUTES.fireAi, tiers: ["Premium", "Elite"] },
    { name: "FIRE Biz", hrefPath: WELCOME_EMAIL_ROUTES.fireBiz, tiers: ["Elite"] },
  ];
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function tierPills(tiers: WelcomeFeatureTier[]): string {
  return tiers
    .map((t) => {
      const color = t === "Elite" ? "#FBBF24" : t === "Premium" ? "#A3E635" : "#a1a1aa";
      return `<span style="display:inline-block;margin:0 4px 4px 0;padding:3px 8px;border-radius:999px;border:1px solid ${color};color:${color};font-size:10px;font-weight:900;letter-spacing:0.06em;text-transform:uppercase;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">${escapeHtml(t)}</span>`;
    })
    .join("");
}

/**
 * Premium branded welcome email for a newly registered FIRE Nepal member.
 * Never include passwords, OTPs, tokens, or financial secrets.
 */
export function buildUserWelcomeEmail(input: WelcomeEmailInput): {
  subject: string;
  html: string;
  text: string;
} {
  const fullName = input.fullName.trim() || "Member";
  const fireNepalId = input.fireNepalId.trim() || "—";
  const plan = input.membershipPlanLabel.trim() || "—";
  const status = input.membershipStatusLabel.trim() || "—";
  const since = input.memberSinceDate.trim() || "—";
  const subject = input.testDelivery ? `[TEST] ${USER_WELCOME_EMAIL_SUBJECT}` : USER_WELCOME_EMAIL_SUBJECT;
  const contact = FIRE_NEPAL_EMAIL_CONTACT;
  const testBanner = input.testDelivery
    ? `<p style="margin:0 0 16px;padding:10px 12px;border-radius:10px;background:rgba(163,230,53,0.12);border:1px solid rgba(163,230,53,0.35);color:${BRAND.lime};font-size:12px;font-weight:800;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">TEST DELIVERY — non-production environment.</p>`
    : "";

  const featureRows = input.features
    .map((f) => {
      const url = welcomeAppUrl(f.hrefPath, input.siteOrigin);
      return `<tr>
<td style="padding:12px 0;border-bottom:1px solid rgba(255,255,255,0.06);font-family:system-ui,-apple-system,Segoe UI,sans-serif;">
<a href="${escapeHtml(url)}" style="color:#fff;font-weight:800;text-decoration:none;font-size:14px;">${escapeHtml(f.name)}</a>
<div style="margin-top:6px;">${tierPills(f.tiers)}</div>
</td>
</tr>`;
    })
    .join("");

  const html = `<!DOCTYPE html><html lang="ne"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<meta http-equiv="X-UA-Compatible" content="IE=edge"/>
<title>${escapeHtml(subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
@media only screen and (max-width:640px){
  .fn-shell{width:100%!important;}
  .fn-pad{padding:22px 18px!important;}
  .fn-cta{display:block!important;width:100%!important;box-sizing:border-box!important;text-align:center!important;margin:0 0 10px!important;}
  .fn-id{font-size:22px!important;}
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
<h1 style="margin:10px 0 0;font-size:26px;line-height:1.25;font-weight:900;color:#fff;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">Welcome to FIRE Nepal</h1>
</td></tr>

<tr><td class="fn-pad" style="padding:28px 28px 8px;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">
${testBanner}
<p style="margin:0 0 10px;font-size:22px;line-height:1.45;font-weight:900;color:#fff;">हार्दिक स्वागत छ, ${escapeHtml(fullName)}!</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.7;color:${BRAND.soft};">आर्थिक स्वतन्त्रतातर्फको तपाईंको नयाँ यात्रा आजबाट सुरु भएको छ।</p>
<p style="margin:0 0 22px;font-size:14px;line-height:1.75;color:${BRAND.muted};">FIRE Nepal परिवारमा जोडिनुभएकोमा धन्यवाद। आफ्नो आम्दानी, खर्च, बचत र लगानीलाई व्यवस्थित गर्दै आर्थिक स्वतन्त्रताको लक्ष्य हासिल गर्ने यात्रा आजैबाट सुरु गर्नुहोस्।</p>

<p style="margin:0 0 12px;font-size:12px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:${BRAND.accent};">Digital Membership Card</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:linear-gradient(145deg,#063222 0%,#0b3d2a 55%,#052116 100%);border:1px solid rgba(163,230,53,0.35);border-radius:16px;">
<tr><td style="padding:22px 20px;font-family:system-ui,-apple-system,Segoe UI,sans-serif;">
<p style="margin:0;font-size:11px;font-weight:900;letter-spacing:0.16em;text-transform:uppercase;color:${BRAND.soft};">FIRE Nepal ID</p>
<p class="fn-id" style="margin:8px 0 18px;font-size:28px;line-height:1.2;font-weight:950;color:${BRAND.lime};letter-spacing:0.04em;">${escapeHtml(fireNepalId)}</p>
<p style="margin:0 0 6px;font-size:13px;color:${BRAND.muted};">Full Name</p>
<p style="margin:0 0 14px;font-size:16px;font-weight:800;color:#fff;">${escapeHtml(fullName)}</p>
<p style="margin:0 0 6px;font-size:13px;color:${BRAND.muted};">Current Membership Plan</p>
<p style="margin:0 0 14px;font-size:16px;font-weight:800;color:#fff;">${escapeHtml(plan)}</p>
<p style="margin:0 0 6px;font-size:13px;color:${BRAND.muted};">Membership Status</p>
<p style="margin:0 0 14px;font-size:16px;font-weight:800;color:#fff;">${escapeHtml(status)}</p>
<p style="margin:0 0 6px;font-size:13px;color:${BRAND.muted};">Member Since</p>
<p style="margin:0;font-size:16px;font-weight:800;color:#fff;">${escapeHtml(since)}</p>
</td></tr>
</table>

<p style="margin:28px 0 10px;font-size:12px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:${BRAND.accent};">Discover FIRE Nepal</p>
<p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:${BRAND.muted};">Features show Free / Premium / Elite availability using FIRE Nepal entitlement tiers.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${featureRows}</table>

<p style="margin:28px 0 10px;font-size:12px;font-weight:900;letter-spacing:0.14em;text-transform:uppercase;color:${BRAND.accent};">Getting Started</p>
<ol style="margin:0 0 8px;padding-left:18px;color:${BRAND.text};font-size:14px;line-height:1.8;">
<li><a href="${escapeHtml(input.profileUrl)}" style="color:${BRAND.accentSoft};font-weight:800;text-decoration:none;">Complete Your Profile</a></li>
<li><a href="${escapeHtml(input.incomeUrl)}" style="color:${BRAND.accentSoft};font-weight:800;text-decoration:none;">Add Your Monthly Income</a></li>
<li><a href="${escapeHtml(input.budgetUrl)}" style="color:${BRAND.accentSoft};font-weight:800;text-decoration:none;">Create Your Budget</a></li>
<li><a href="${escapeHtml(input.goalsUrl)}" style="color:${BRAND.accentSoft};font-weight:800;text-decoration:none;">Set Your First Saving Goal</a></li>
<li><a href="${escapeHtml(input.fireJourneyUrl)}" style="color:${BRAND.accentSoft};font-weight:800;text-decoration:none;">Start Your FIRE Journey</a></li>
</ol>

<p style="margin:26px 0 8px;">
<a class="fn-cta" href="${escapeHtml(input.startJourneyUrl)}" style="display:inline-block;padding:14px 22px;border-radius:12px;background:linear-gradient(135deg,#65A30D,#A3E635);color:#052e16;font-weight:900;text-decoration:none;font-size:14px;">Start My FIRE Journey</a>
</p>
<p style="margin:0 0 8px;">
<a class="fn-cta" href="${escapeHtml(input.membershipPlansUrl)}" style="display:inline-block;padding:14px 22px;border-radius:12px;background:transparent;border:2px solid ${BRAND.accentSoft};color:${BRAND.accentSoft};font-weight:900;text-decoration:none;font-size:14px;">Explore Premium &amp; Elite Plans</a>
</p>
<p style="margin:0 0 8px;">
<a class="fn-cta" href="${escapeHtml(input.supportUrl)}" style="display:inline-block;padding:12px 18px;border-radius:12px;color:#a7f3d0;font-weight:800;text-decoration:underline;font-size:13px;">Contact Support</a>
</p>
</td></tr>

<tr><td style="padding:28px 24px;background:#031710;color:${BRAND.soft};text-align:center;border-top:1px solid rgba(187,247,208,0.18);font-family:system-ui,-apple-system,Segoe UI,sans-serif;">
<p style="margin:0 0 10px;font-size:15px;font-weight:900;color:#fff;line-height:1.6;">कमाउनुहोस्। बचत गर्नुहोस्। लगानी गर्नुहोस्। स्वतन्त्र बन्नुहोस्।</p>
<p style="margin:0 0 6px;font-size:13px;font-weight:800;color:${BRAND.soft};">FIRE Nepal — Financial Independence, Retire Early</p>
<a href="${escapeHtml(contact.websiteUrl)}" style="color:${BRAND.accentSoft};font-size:14px;font-weight:900;text-decoration:none;">${escapeHtml(contact.websiteLabel)}</a>
<p style="margin:16px 0 0;font-size:11px;font-weight:700;color:#86efac;">${escapeHtml(contact.copyright)}</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const text = [
    input.testDelivery ? "TEST DELIVERY — non-production environment." : null,
    `हार्दिक स्वागत छ, ${fullName}!`,
    "",
    "आर्थिक स्वतन्त्रतातर्फको तपाईंको नयाँ यात्रा आजबाट सुरु भएको छ।",
    "",
    "FIRE Nepal परिवारमा जोडिनुभएकोमा धन्यवाद। आफ्नो आम्दानी, खर्च, बचत र लगानीलाई व्यवस्थित गर्दै आर्थिक स्वतन्त्रताको लक्ष्य हासिल गर्ने यात्रा आजैबाट सुरु गर्नुहोस्।",
    "",
    "Digital Membership Card:",
    `• Full Name: ${fullName}`,
    `• FIRE Nepal ID: ${fireNepalId}`,
    `• Current Membership Plan: ${plan}`,
    `• Membership Status: ${status}`,
    `• Member Since: ${since}`,
    "",
    "Discover FIRE Nepal:",
    ...input.features.map((f) => `• ${f.name} [${f.tiers.join(" / ")}] — ${welcomeAppUrl(f.hrefPath, input.siteOrigin)}`),
    "",
    "Getting Started:",
    `1. Complete Your Profile — ${input.profileUrl}`,
    `2. Add Your Monthly Income — ${input.incomeUrl}`,
    `3. Create Your Budget — ${input.budgetUrl}`,
    `4. Set Your First Saving Goal — ${input.goalsUrl}`,
    `5. Start Your FIRE Journey — ${input.fireJourneyUrl}`,
    "",
    `Start My FIRE Journey: ${input.startJourneyUrl}`,
    `Explore Premium & Elite Plans: ${input.membershipPlansUrl}`,
    `Contact Support: ${input.supportUrl}`,
    "",
    "कमाउनुहोस्। बचत गर्नुहोस्। लगानी गर्नुहोस्। स्वतन्त्र बन्नुहोस्।",
    "FIRE Nepal — Financial Independence, Retire Early",
    contact.websiteLabel,
  ]
    .filter((line) => line != null)
    .join("\n");

  return { subject, html, text };
}
