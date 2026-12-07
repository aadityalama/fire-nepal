"use client";

import { Check, Crown, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useHomepageLanguage } from "@/contexts/HomepageLanguageContext";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { getEliteUpgradeCopy } from "@/lib/family-household/elite-upgrade-i18n";
import {
  ELITE_MEMBERSHIP_CHECKOUT_HREF,
  formatEliteMembershipPriceNpr,
  getEliteMembershipPriceNpr,
} from "@/lib/family-household/elite-upgrade";

export type EliteUpgradeModalProps = {
  open: boolean;
  onClose: () => void;
};

/**
 * Premium Elite upgrade modal / mobile bottom sheet for Family Workspace owner gates.
 * Pricing comes from MEMBERSHIP_PLAN_PRICE_NPR — never hardcode amounts here.
 */
export function EliteUpgradeModal({ open, onClose }: EliteUpgradeModalProps) {
  const router = useRouter();
  const { language } = useHomepageLanguage();
  const copy = getEliteUpgradeCopy(language);
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const priceNpr = getEliteMembershipPriceNpr();
  const priceLabel = formatEliteMembershipPriceNpr(priceNpr);

  useFocusTrap(open && mounted, panelRef);

  useEffect(() => {
    queueMicrotask(() => setMounted(true));
  }, []);

  useEffect(() => {
    if (!open) {
      setVisible(false);
      return;
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const show = window.requestAnimationFrame(() => setVisible(true));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(show);
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!mounted || !open) return null;

  const goUpgrade = () => {
    onClose();
    router.push(ELITE_MEMBERSHIP_CHECKOUT_HREF);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-end justify-center sm:items-center sm:p-4"
      role="presentation"
      data-testid="elite-upgrade-modal"
    >
      <button
        type="button"
        className={`absolute inset-0 bg-black/75 backdrop-blur-sm transition-opacity duration-300 motion-reduce:transition-none ${
          visible ? "opacity-100" : "opacity-0"
        }`}
        aria-label={copy.secondaryCta}
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className={`relative z-10 flex max-h-[min(94dvh,880px)] w-full max-w-lg flex-col overflow-hidden rounded-t-[1.75rem] border border-amber-400/30 bg-gradient-to-b from-[#1a1408] via-[#0c0a06] to-[#050403] text-amber-50 shadow-[0_-24px_80px_-12px_rgba(0,0,0,0.65)] transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none sm:rounded-[1.75rem] sm:shadow-[0_28px_90px_-16px_rgba(245,158,11,0.22)] ${
          visible ? "translate-y-0 opacity-100 sm:scale-100" : "translate-y-8 opacity-0 sm:translate-y-4 sm:scale-[0.98]"
        }`}
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-300/60 to-transparent" />
        <div className="pointer-events-none absolute -top-24 left-1/2 h-48 w-72 -translate-x-1/2 rounded-full bg-amber-500/20 blur-3xl" />

        <div className="relative flex shrink-0 items-start justify-between gap-3 border-b border-amber-400/15 px-4 py-4 sm:px-5">
          <div className="flex min-w-0 items-start gap-3">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-amber-400/35 bg-gradient-to-br from-amber-500/30 to-amber-700/10 text-amber-200 shadow-[0_0_24px_rgba(245,158,11,0.25)]">
              <Crown size={24} strokeWidth={2.2} aria-hidden />
            </div>
            <div className="min-w-0 pt-0.5">
              <h2 id={titleId} className="text-lg font-black tracking-tight text-amber-50 sm:text-xl">
                {copy.title}
              </h2>
              <p className="mt-0.5 text-xs font-bold uppercase tracking-[0.14em] text-amber-300/80">{copy.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.secondaryCta}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber-400/20 text-amber-100/80 transition hover:bg-amber-500/10 hover:text-amber-50"
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          <p id={descId} className="text-sm font-semibold leading-relaxed text-amber-100/75">
            {copy.description}
          </p>

          <ul className="mt-4 space-y-2.5">
            {copy.benefits.map((benefit) => (
              <li key={benefit} className="flex items-start gap-2.5 text-sm font-semibold text-amber-50/95">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border border-amber-400/35 bg-amber-500/15 text-amber-300">
                  <Check size={12} strokeWidth={3} aria-hidden />
                </span>
                <span>{benefit}</span>
              </li>
            ))}
          </ul>

          <div className="mt-5 rounded-2xl border border-amber-400/25 bg-gradient-to-r from-amber-500/15 via-amber-600/10 to-transparent px-4 py-3">
            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-amber-300/75">{copy.priceLabel}</p>
            <p className="mt-1 text-2xl font-black tabular-nums tracking-tight text-amber-50">
              {priceLabel}
              <span className="ml-1 text-sm font-bold text-amber-200/70">{copy.pricePeriod}</span>
            </p>
          </div>

          <p className="mt-3 text-[11px] font-semibold leading-relaxed text-amber-100/55">{copy.inviteNote}</p>
        </div>

        <div className="relative shrink-0 border-t border-amber-400/15 bg-black/35 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              data-autofocus
              data-testid="elite-upgrade-primary-cta"
              onClick={goUpgrade}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 via-amber-300 to-yellow-200 px-4 text-sm font-black text-amber-950 shadow-[0_12px_36px_-10px_rgba(245,158,11,0.55)] transition hover:brightness-105 active:scale-[0.99] sm:min-h-[44px]"
            >
              <Crown size={16} aria-hidden />
              {copy.primaryCta}
            </button>
            <button
              type="button"
              data-testid="elite-upgrade-secondary-cta"
              onClick={onClose}
              className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-amber-400/25 px-5 text-sm font-bold text-amber-100/90 transition hover:bg-amber-500/10 sm:min-h-[44px]"
            >
              {copy.secondaryCta}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
