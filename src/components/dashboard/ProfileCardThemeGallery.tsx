"use client";

import {
  BadgeCheck,
  CalendarDays,
  Camera,
  Check,
  Crown,
  Gem,
  Hash,
  Mail,
  Phone,
  Sparkles,
  Timer,
  UserRound,
} from "lucide-react";
import type { ReactNode } from "react";
import { TIER_DISPLAY, type FireMembershipTier } from "@/lib/fire-membership";
import {
  FREE_PRICING_CARD_THEME,
  getProfileCardTheme,
  type ProfileCardTheme,
} from "@/lib/profile-card-theme";

function GalleryValueCard({
  theme,
  icon,
  label,
  value,
}: {
  theme: ProfileCardTheme;
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className={theme.valueCard}>
      <div className="flex items-center gap-2">
        <span className={theme.valueCardIconWrap}>{icon}</span>
        <p className={theme.valueCardLabel}>{label}</p>
      </div>
      <p className={theme.valueCardValue}>{value}</p>
    </div>
  );
}

function GalleryCard({ plan }: { plan: FireMembershipTier }) {
  const theme = getProfileCardTheme(plan);
  return (
    <section data-profile-card-theme={theme.id} className={theme.shell}>
      {theme.glowA ? <div className={theme.glowA} aria-hidden /> : null}
      {theme.glowB ? <div className={theme.glowB} aria-hidden /> : null}
      <div className="relative z-10 flex flex-col gap-6 xl:flex-row xl:items-start xl:justify-between">
        <div className="flex min-w-0 flex-col gap-5 sm:flex-row sm:items-start">
          <div className={theme.photoRing}>
            <div className={theme.photoPlaceholder}>
              <UserRound size={48} strokeWidth={1.75} />
            </div>
            <span className={theme.cameraButton} aria-hidden>
              <Camera size={18} strokeWidth={2.5} />
            </span>
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className={theme.name}>Aarav Shrestha</h2>
              <span className={theme.verifiedBadge}>
                <BadgeCheck size={14} strokeWidth={2.5} />
                Verified
              </span>
              <span className={theme.membershipBadge}>
                {plan === "elite" ? <Crown size={14} className={theme.membershipBadgeIcon} /> : null}
                {plan === "premium" ? <Gem size={14} className={theme.membershipBadgeIcon} /> : null}
                {plan === "free" ? <Sparkles size={14} className={theme.membershipBadgeIcon} /> : null}
                {TIER_DISPLAY[plan].label}
              </span>
            </div>
            <div className={theme.contact}>
              <p className="flex min-w-0 items-center gap-2">
                <Mail size={16} className={theme.contactIcon} aria-hidden />
                <span className="min-w-0 truncate">aarav@example.com</span>
              </p>
              <p className="flex items-center gap-2">
                <Phone size={16} className={theme.contactIcon} aria-hidden />
                +977 980-0000000
              </p>
            </div>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3 xl:min-w-[31rem]">
          <div className={`sm:col-span-3 rounded-2xl border p-4 shadow-[0_18px_50px_rgba(0,0,0,0.25)] ${theme.countdownActive}`}>
            <p className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.16em] opacity-90">
              <Timer size={16} aria-hidden />
              Membership countdown
            </p>
            <p className="mt-2 text-2xl font-black tracking-tight tabular-nums">120 Days Remaining</p>
            <p className="mt-1 text-sm font-semibold opacity-85">Renews on Apr 4, 2027</p>
          </div>
          <GalleryValueCard theme={theme} icon={<Hash size={16} />} label="FIRE Nepal ID" value="FN-10001" />
          <GalleryValueCard theme={theme} icon={<CalendarDays size={16} />} label="Joined Date" value="Jan 12, 2025" />
          <GalleryValueCard theme={theme} icon={<Timer size={16} />} label="Expiry Date" value="Apr 4, 2027" />
        </div>
      </div>
    </section>
  );
}

const FREE_PRICING_BULLETS = [
  "Basic dashboard & FIRE calculator",
  "Limited charts & cashflow tracking",
  "Basic portfolio workspace",
  "Limited AI insights",
] as const;

/** Plans & Billing Free pricing card mock — same FREE_PRICING_CARD_THEME tokens. */
function FreePricingCardGallery() {
  return (
    <div
      data-pricing-card-theme="free"
      className={`relative flex min-h-0 w-full max-w-md flex-col rounded-[1.5rem] border p-6 shadow-[0_24px_60px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:p-7 ${FREE_PRICING_CARD_THEME.shellActive}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Sparkles className={FREE_PRICING_CARD_THEME.icon} size={22} />
        <h3 className={FREE_PRICING_CARD_THEME.title}>Free</h3>
      </div>
      <p className={FREE_PRICING_CARD_THEME.tagline}>
        Core workspace for tracking FIRE progress and exploring tools.
      </p>
      <div className="mt-4">
        <p className={FREE_PRICING_CARD_THEME.price}>NPR 0</p>
        <p className={FREE_PRICING_CARD_THEME.priceHint}>Core access · upgrade anytime</p>
      </div>
      <ul className="mt-6 flex flex-1 flex-col gap-3">
        {FREE_PRICING_BULLETS.map((b) => (
          <li key={b} className="flex min-h-[2.25rem] items-start gap-2.5 rounded-lg sm:min-h-0">
            <Check className={FREE_PRICING_CARD_THEME.check} size={16} strokeWidth={3} aria-hidden />
            <span className={FREE_PRICING_CARD_THEME.featureText} title={b}>
              {b}
            </span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className={`mt-auto flex w-full items-center justify-center rounded-xl border px-4 pb-3.5 pt-8 text-sm font-black transition ${FREE_PRICING_CARD_THEME.buttonCurrent}`}
      >
        Current Plan
      </button>
    </div>
  );
}

/** Local visual QA gallery — real Tailwind theme tokens from profile-card-theme. */
export function ProfileCardThemeGallery() {
  return (
    <div className="mx-auto max-w-6xl space-y-8 bg-[#030806] px-4 py-8 pb-16 text-white">
      <header>
        <p className="text-[11px] font-black uppercase tracking-[0.18em] text-emerald-300/75">Visual QA</p>
        <h1 className="mt-2 text-2xl font-black tracking-tight">Member Profile Card Themes</h1>
        <p className="mt-2 text-sm font-semibold text-zinc-400">
          Free (graphite) · Premium (existing emerald) · Elite (black &amp; gold)
        </p>
      </header>
      {(["free", "premium", "elite"] as const).map((plan) => (
        <div key={plan}>
          <p className="mb-3 text-[11px] font-black uppercase tracking-[0.16em] text-emerald-200/70">
            {plan} theme
          </p>
          <GalleryCard plan={plan} />
        </div>
      ))}

      <section className="border-t border-white/10 pt-8">
        <p className="mb-3 text-[11px] font-black uppercase tracking-[0.16em] text-slate-300/80">
          Plans &amp; Billing — Free pricing card (Silver Graphite)
        </p>
        <p className="mb-5 max-w-2xl text-sm font-semibold text-zinc-400">
          Same Free membership tokens as My Profile — no emerald tint on shell, checks, or Current Plan.
        </p>
        <FreePricingCardGallery />
      </section>
    </div>
  );
}
