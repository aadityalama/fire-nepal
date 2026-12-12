"use client";

import { BadgeCheck, CreditCard, Lock, Receipt, Settings, UserRound } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";

type ToolLauncherItem = {
  href: string;
  title: string;
  icon: LucideIcon;
  accent: string;
};

const ACCOUNT_TOOLS: ToolLauncherItem[] = [
  {
    href: "/dashboard/profile",
    title: "My Profile",
    icon: UserRound,
    accent: "from-emerald-500/20 to-lime-400/10",
  },
  {
    href: "/dashboard/membership",
    title: "Membership",
    icon: BadgeCheck,
    accent: "from-amber-500/15 to-emerald-500/10",
  },
  {
    href: "/dashboard/subscription-billing",
    title: "Subscription & Billing",
    icon: Receipt,
    accent: "from-lime-400/15 to-emerald-500/10",
  },
  {
    href: "/dashboard/security",
    title: "Security",
    icon: Lock,
    accent: "from-sky-500/15 to-emerald-500/10",
  },
  {
    href: "/dashboard/settings",
    title: "Settings",
    icon: Settings,
    accent: "from-indigo-500/15 to-emerald-500/10",
  },
  {
    href: "/account",
    title: "Account",
    icon: CreditCard,
    accent: "from-emerald-500/20 to-cyan-400/10",
  },
];

function CompactToolCard({ item, light }: { item: ToolLauncherItem; light: boolean }) {
  return (
    <Link
      href={item.href}
      className={`group relative flex h-[108px] touch-manipulation flex-col items-center justify-center gap-2.5 overflow-hidden rounded-2xl border px-3 py-3 transition duration-200 active:scale-[0.98] sm:h-[112px] ${
        light
          ? "border-emerald-200/80 bg-white/95 shadow-[0_12px_40px_-24px_rgba(15,23,42,0.12)] hover:border-emerald-400/50"
          : "border-emerald-400/15 bg-emerald-950/35 shadow-[0_20px_60px_rgba(0,0,0,0.35)] hover:border-emerald-300/35"
      }`}
    >
      <div className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${item.accent} opacity-90`} aria-hidden />
      <span
        className={`relative z-10 grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${
          light ? "border-emerald-200/80 bg-emerald-50 text-emerald-700" : "border-white/10 bg-black/30 text-lime-200"
        }`}
      >
        <item.icon size={20} strokeWidth={2.1} />
      </span>
      <h3
        className={`relative z-10 max-w-full truncate px-1 text-center text-xs font-black leading-tight sm:text-sm ${
          light ? "text-slate-900" : "text-white"
        }`}
      >
        {item.title}
      </h3>
    </Link>
  );
}

/** Lazily loaded account launcher grid — keeps hub first paint lighter. */
export function HubAccountTools({ light }: { light: boolean }) {
  return (
    <div className="mt-2.5 grid grid-cols-2 gap-3 sm:gap-4">
      {ACCOUNT_TOOLS.map((item) => (
        <CompactToolCard key={`${item.href}-${item.title}`} item={item} light={light} />
      ))}
    </div>
  );
}
