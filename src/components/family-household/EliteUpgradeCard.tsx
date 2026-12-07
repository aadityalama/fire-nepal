"use client";

import { Crown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useHomepageLanguage } from "@/contexts/HomepageLanguageContext";
import { getEliteUpgradeCopy } from "@/lib/family-household/elite-upgrade-i18n";
import {
  ELITE_MEMBERSHIP_CHECKOUT_HREF,
  formatEliteMembershipPriceNpr,
  getEliteMembershipPriceNpr,
} from "@/lib/family-household/elite-upgrade";

export type EliteUpgradeCardProps = {
  className?: string;
  onOpenModal?: () => void;
};

/**
 * Inline Elite upgrade card for Family Workspace — replaces membership restriction warnings.
 */
export function EliteUpgradeCard({ className = "", onOpenModal }: EliteUpgradeCardProps) {
  const router = useRouter();
  const { language } = useHomepageLanguage();
  const copy = getEliteUpgradeCopy(language);
  const priceLabel = formatEliteMembershipPriceNpr(getEliteMembershipPriceNpr());

  const goUpgrade = () => {
    if (onOpenModal) {
      onOpenModal();
      return;
    }
    router.push(ELITE_MEMBERSHIP_CHECKOUT_HREF);
  };

  return (
    <div
      data-testid="elite-upgrade-card"
      className={`relative overflow-hidden rounded-2xl border border-amber-400/30 bg-gradient-to-br from-[#1a1408] via-[#0f0c07] to-[#050403] p-4 text-amber-50 shadow-[0_16px_40px_-20px_rgba(0,0,0,0.45)] ${className}`}
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-300/50 to-transparent" />
      <div className="pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-amber-500/15 blur-2xl" />

      <div className="relative flex items-start gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-amber-400/35 bg-amber-500/15 text-amber-300">
          <Crown size={20} aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-amber-300/80">{copy.cardEyebrow}</p>
          <h4 className="mt-1 text-base font-black tracking-tight text-amber-50">{copy.cardTitle}</h4>
          <p className="mt-1.5 text-xs font-semibold leading-relaxed text-amber-100/70">{copy.cardBody}</p>
          <p className="mt-2 text-sm font-black tabular-nums text-amber-200">
            {priceLabel}
            <span className="ml-1 text-[11px] font-bold text-amber-200/65">{copy.pricePeriod}</span>
          </p>
        </div>
      </div>

      <button
        type="button"
        data-testid="elite-upgrade-card-cta"
        onClick={goUpgrade}
        className="relative mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 via-amber-300 to-yellow-200 px-4 text-sm font-black text-amber-950 shadow-[0_10px_28px_-12px_rgba(245,158,11,0.5)] transition hover:brightness-105 active:scale-[0.99] sm:min-h-[44px]"
      >
        <Crown size={15} aria-hidden />
        {copy.cardCta}
      </button>
    </div>
  );
}
