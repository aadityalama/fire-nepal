import type { FireMembershipTier } from "@/lib/fire-membership";
import type { MembershipExpiryStatus } from "@/lib/membership-expiry-status";
import { membershipExpiryTone } from "@/lib/membership-expiry-status";

/**
 * Visual theme tokens for the Member Profile Dashboard hero card only.
 * Driven by authoritative membership.plan (display SOT) — not accessPlan.
 */
export type ProfileCardThemeId = FireMembershipTier;

export type ProfileCardTheme = {
  id: ProfileCardThemeId;
  /** Outer card shell classes (background, border, shadow). */
  shell: string;
  /** Decorative ambient blobs (empty string = none). */
  glowA: string;
  glowB: string;
  /** Profile photo ring + glow. */
  photoRing: string;
  photoPlaceholder: string;
  cameraButton: string;
  /** Name / contact copy. */
  name: string;
  contact: string;
  contactIcon: string;
  /** Verification badge (email verified / pending). */
  verifiedBadge: string;
  /** Membership tier badge shell (gradient/border handled separately for icons). */
  membershipBadge: string;
  membershipBadgeIcon: string;
  /** Inner value cards (FIRE Nepal ID, Joined, Expiry). */
  valueCard: string;
  valueCardLabel: string;
  valueCardIconWrap: string;
  valueCardValue: string;
  /** Active (non-warning) countdown tone — warnings stay amber/red. */
  countdownActive: string;
};

/** Premium = existing emerald card — preserve exact classes. */
const PREMIUM_THEME: ProfileCardTheme = {
  id: "premium",
  shell:
    "relative overflow-hidden rounded-[1.75rem] border border-emerald-500/20 bg-gradient-to-br from-emerald-500/[0.12] via-[#04140f]/95 to-[#020807] p-5 shadow-[0_28px_80px_rgba(0,0,0,0.55)] backdrop-blur-2xl sm:p-6 lg:p-7",
  glowA: "pointer-events-none absolute -left-24 top-0 h-72 w-72 rounded-full bg-lime-400/10 blur-3xl",
  glowB: "pointer-events-none absolute right-0 top-0 h-48 w-48 rounded-full bg-emerald-400/10 blur-3xl",
  photoRing:
    "relative aspect-square h-[112px] w-[112px] shrink-0 overflow-hidden rounded-full border border-emerald-300/30 bg-emerald-500/10 shadow-[0_0_42px_rgba(16,185,129,0.24)] ring-4 ring-emerald-500/10 lg:h-[140px] lg:w-[140px]",
  photoPlaceholder: "grid h-full w-full place-items-center text-emerald-200",
  cameraButton:
    "absolute bottom-1 right-1 grid h-10 w-10 place-items-center rounded-full border border-emerald-300/35 bg-emerald-500 text-emerald-950 shadow-lg transition hover:scale-105",
  name: "min-w-0 break-words text-2xl font-black tracking-tight text-white sm:text-3xl",
  contact: "mt-4 space-y-2 text-sm font-semibold text-emerald-50/82",
  contactIcon: "shrink-0 text-emerald-300",
  verifiedBadge:
    "inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-emerald-100",
  membershipBadge:
    "inline-flex items-center gap-1.5 rounded-full border border-emerald-400/45 bg-gradient-to-r from-emerald-500/40 to-lime-400/30 px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-white shadow-lg ring-1 ring-white/10",
  membershipBadgeIcon: "text-emerald-100",
  valueCard:
    "group rounded-2xl border border-white/10 bg-white/[0.045] p-4 shadow-[0_18px_50px_rgba(0,0,0,0.32)] backdrop-blur-xl transition duration-300 hover:-translate-y-0.5 hover:border-emerald-400/25 hover:bg-emerald-500/[0.06]",
  valueCardLabel: "text-[10px] font-black uppercase tracking-[0.16em] text-emerald-200/60",
  valueCardIconWrap:
    "grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-emerald-400/20 bg-emerald-500/10 text-emerald-200",
  valueCardValue: "mt-3 break-words text-base font-black tracking-tight text-white sm:text-lg",
  countdownActive: "border-emerald-400/35 bg-emerald-500/15 text-emerald-100",
};

const FREE_THEME: ProfileCardTheme = {
  id: "free",
  shell:
    "relative overflow-hidden rounded-[1.75rem] border border-[#64748B]/55 bg-gradient-to-br from-[#293441] via-[#101820] to-[#0B1218] p-5 shadow-[0_28px_80px_rgba(0,0,0,0.55)] backdrop-blur-2xl sm:p-6 lg:p-7",
  glowA: "pointer-events-none absolute -left-24 top-0 h-72 w-72 rounded-full bg-slate-400/10 blur-3xl",
  glowB: "pointer-events-none absolute right-0 top-0 h-48 w-48 rounded-full bg-slate-500/10 blur-3xl",
  photoRing:
    "relative aspect-square h-[112px] w-[112px] shrink-0 overflow-hidden rounded-full border-2 border-[#CBD5E1]/70 bg-[#293441] shadow-[0_0_36px_rgba(148,163,184,0.28)] ring-4 ring-[#64748B]/25 lg:h-[140px] lg:w-[140px]",
  photoPlaceholder: "grid h-full w-full place-items-center text-[#CBD5E1]",
  cameraButton:
    "absolute bottom-1 right-1 grid h-10 w-10 place-items-center rounded-full border border-[#CBD5E1]/50 bg-[#64748B] text-[#101820] shadow-lg transition hover:scale-105",
  name: "min-w-0 break-words text-2xl font-black tracking-tight text-[#F1F5F9] sm:text-3xl",
  contact: "mt-4 space-y-2 text-sm font-semibold text-[#CBD5E1]/90",
  contactIcon: "shrink-0 text-[#CBD5E1]",
  verifiedBadge:
    "inline-flex items-center gap-1.5 rounded-full border border-[#64748B]/70 bg-[#293441] px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-[#CBD5E1]",
  membershipBadge:
    "inline-flex items-center gap-1.5 rounded-full border border-[#CBD5E1]/55 bg-gradient-to-r from-[#64748B]/50 to-[#475569]/40 px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-[#F8FAFC] shadow-lg ring-1 ring-[#CBD5E1]/15",
  membershipBadgeIcon: "text-[#CBD5E1]",
  valueCard:
    "group rounded-2xl border border-[#64748B]/45 bg-[#293441] p-4 shadow-[0_18px_50px_rgba(0,0,0,0.32)] backdrop-blur-xl transition duration-300 hover:-translate-y-0.5 hover:border-[#CBD5E1]/40 hover:bg-[#314050]",
  valueCardLabel: "text-[10px] font-black uppercase tracking-[0.16em] text-[#94A3B8]",
  valueCardIconWrap:
    "grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-[#64748B]/50 bg-[#101820]/80 text-[#CBD5E1]",
  valueCardValue: "mt-3 break-words text-base font-black tracking-tight text-[#F1F5F9] sm:text-lg",
  countdownActive: "border-[#64748B]/55 bg-[#293441] text-[#E2E8F0]",
};

const ELITE_THEME: ProfileCardTheme = {
  id: "elite",
  shell:
    "relative overflow-hidden rounded-[1.75rem] border border-[#D4AF37]/55 bg-gradient-to-br from-[#352A12] via-[#18150D] to-[#0C0A06] p-5 shadow-[0_28px_80px_rgba(0,0,0,0.6)] backdrop-blur-2xl sm:p-6 lg:p-7",
  glowA: "pointer-events-none absolute -left-24 top-0 h-72 w-72 rounded-full bg-[#D4AF37]/12 blur-3xl",
  glowB: "pointer-events-none absolute right-0 top-0 h-48 w-48 rounded-full bg-[#F5D77B]/10 blur-3xl",
  photoRing:
    "relative aspect-square h-[112px] w-[112px] shrink-0 overflow-hidden rounded-full border-2 border-[#D4AF37]/80 bg-[#352A12] shadow-[0_0_42px_rgba(212,175,55,0.35)] ring-4 ring-[#D4AF37]/20 lg:h-[140px] lg:w-[140px]",
  photoPlaceholder: "grid h-full w-full place-items-center text-[#F5D77B]",
  cameraButton:
    "absolute bottom-1 right-1 grid h-10 w-10 place-items-center rounded-full border border-[#F5D77B]/55 bg-[#D4AF37] text-[#18150D] shadow-lg transition hover:scale-105",
  name: "min-w-0 break-words text-2xl font-black tracking-tight text-[#FFF4D4] sm:text-3xl",
  contact: "mt-4 space-y-2 text-sm font-semibold text-[#FFF4D4]/85",
  contactIcon: "shrink-0 text-[#F5D77B]",
  verifiedBadge:
    "inline-flex items-center gap-1.5 rounded-full border border-[#D4AF37]/45 bg-[#352A12] px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-[#F5D77B]",
  membershipBadge:
    "inline-flex items-center gap-1.5 rounded-full border border-[#D4AF37]/70 bg-gradient-to-r from-[#D4AF37]/35 to-[#F5D77B]/25 px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-[#FFF4D4] shadow-[0_0_18px_rgba(212,175,55,0.28)] ring-1 ring-[#F5D77B]/20",
  membershipBadgeIcon: "text-[#F5D77B]",
  valueCard:
    "group rounded-2xl border border-[#D4AF37]/35 bg-[#352A12] p-4 shadow-[0_18px_50px_rgba(0,0,0,0.35)] backdrop-blur-xl transition duration-300 hover:-translate-y-0.5 hover:border-[#F5D77B]/45 hover:bg-[#403318]",
  valueCardLabel: "text-[10px] font-black uppercase tracking-[0.16em] text-[#F5D77B]/75",
  valueCardIconWrap:
    "grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-[#D4AF37]/40 bg-[#18150D]/90 text-[#F5D77B]",
  valueCardValue: "mt-3 break-words text-base font-black tracking-tight text-[#FFF4D4] sm:text-lg",
  countdownActive: "border-[#D4AF37]/45 bg-[#352A12] text-[#FFF4D4]",
};

export const PROFILE_CARD_THEMES: Record<ProfileCardThemeId, ProfileCardTheme> = {
  free: FREE_THEME,
  premium: PREMIUM_THEME,
  elite: ELITE_THEME,
};

export function getProfileCardTheme(plan: FireMembershipTier): ProfileCardTheme {
  return PROFILE_CARD_THEMES[plan] ?? PROFILE_CARD_THEMES.free;
}

/**
 * Resolve which plan drives the profile card theme.
 * Prefer MembershipService canonical plan once loaded.
 * While entitlement is in flight, use the loaded profile plan (same user_profiles SOT) —
 * never fall back to the empty entitlement default Free.
 */
export function resolveProfileCardThemePlan(input: {
  entitlementUserId: string;
  entitlementPlan: FireMembershipTier;
  entitlementLoading: boolean;
  profilePlan: FireMembershipTier | null | undefined;
}): FireMembershipTier | null {
  if (input.entitlementUserId) return input.entitlementPlan;
  if (input.profilePlan === "free" || input.profilePlan === "premium" || input.profilePlan === "elite") {
    return input.profilePlan;
  }
  if (input.entitlementLoading) return null;
  return null;
}

/** Countdown chip classes — preserve amber/red warning indicators across themes. */
export function profileCardCountdownTone(
  status: MembershipExpiryStatus,
  theme: ProfileCardTheme,
): string {
  const tone = membershipExpiryTone(status);
  if (tone === "amber") return "border-amber-400/40 bg-amber-500/15 text-amber-100";
  if (tone === "red") return "border-red-400/45 bg-red-500/15 text-red-100";
  return theme.countdownActive;
}

/**
 * Shared Free membership Silver / Graphite palette — same tokens as the My Profile Free card.
 * Used by Plans & Billing Free pricing card for visual consistency.
 */
export const FREE_MEMBERSHIP_PALETTE = {
  background: "#101820",
  inner: "#293441",
  border: "#64748B",
  accent: "#CBD5E1",
  text: "#F1F5F9",
  muted: "#94A3B8",
} as const;

/** Plans & Billing — Free pricing card chrome (no emerald tint). */
export type FreePricingCardTheme = {
  shell: string;
  shellActive: string;
  icon: string;
  title: string;
  tagline: string;
  price: string;
  priceHint: string;
  check: string;
  featureText: string;
  buttonCurrent: string;
  buttonIdle: string;
};

export const FREE_PRICING_CARD_THEME: FreePricingCardTheme = {
  shell:
    "border-[#64748B]/55 bg-gradient-to-b from-[#293441] via-[#101820] to-[#0B1218] hover:-translate-y-0.5 hover:border-[#CBD5E1]/45",
  shellActive:
    "border-[#CBD5E1]/60 bg-gradient-to-b from-[#314050] via-[#101820] to-[#0B1218] ring-1 ring-[#64748B]/40 hover:-translate-y-0.5",
  icon: "shrink-0 text-[#CBD5E1]",
  title: "min-w-0 truncate text-xl font-black tracking-tight text-[#F1F5F9]",
  tagline: "mt-3 min-h-[2.75rem] text-sm font-semibold leading-snug text-[#94A3B8] sm:min-h-[2.5rem]",
  price: "text-3xl font-black tracking-tight text-[#F1F5F9] tabular-nums",
  priceHint: "mt-1 text-xs font-semibold text-[#94A3B8]",
  check: "mt-0.5 h-4 w-4 shrink-0 text-[#CBD5E1]",
  featureText: "min-w-0 flex-1 truncate text-[13px] font-semibold leading-snug tracking-tight text-[#CBD5E1]/90 sm:text-sm",
  buttonCurrent:
    "border border-[#64748B]/70 bg-[#293441] text-[#F1F5F9] hover:bg-[#314050] hover:border-[#CBD5E1]/50",
  buttonIdle:
    "border border-[#CBD5E1]/45 bg-gradient-to-r from-[#64748B]/55 to-[#475569]/45 text-[#F8FAFC] shadow-lg hover:brightness-110",
};
