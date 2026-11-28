"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { TrendingUp } from "lucide-react";
import { PremiumGlassCard } from "@/components/portfolio/premium/PremiumGlassCard";
import { useFireTheme } from "@/contexts/FireThemeContext";

type KpiMetricCardProps = {
  label: string;
  icon: LucideIcon;
  value: string;
  usdHint?: string;
  secondaryValue?: string;
  deltaLabel?: string;
  deltaPositive?: boolean;
  sparkline: number[];
  sparkVariant?: "emerald" | "violet" | "amber";
  footer?: ReactNode;
  /** Optional progress bar 0–100 */
  progressPct?: number;
  /** Tighter Bloomberg-style card (wealth dashboard default). */
  compact?: boolean;
};

function kpiLabelLines(label: string): string[] {
  const normalized = label.trim().toLowerCase();
  switch (normalized) {
    case "total net worth":
      return ["TOTAL NET", "WORTH"];
    case "monthly passive income":
      return ["MONTHLY PASSIVE", "INCOME"];
    case "fire progress":
      return ["FIRE", "PROGRESS"];
    case "fire number":
      return ["FIRE", "NUMBER"];
    case "estimated fire date":
      return ["ESTIMATED FIRE", "DATE"];
    default:
      return [label.toUpperCase()];
  }
}

export function KpiMetricCard({
  label,
  icon: Icon,
  value,
  usdHint,
  secondaryValue,
  deltaLabel,
  deltaPositive = true,
  footer,
  progressPct,
  compact = true,
}: KpiMetricCardProps) {
  const { resolvedTheme } = useFireTheme();
  const light = resolvedTheme === "light";
  const hasProgress = typeof progressPct === "number";
  const labelLines = kpiLabelLines(label);
  const secondaryText = secondaryValue ?? (usdHint ? `≈ ${usdHint}` : undefined);
  const trendText = deltaLabel ?? (hasProgress ? "Progress line" : "Live portfolio snapshot");

  const kpiLabelClass = light
    ? "min-w-0 font-semibold uppercase leading-[1.15] tracking-[0.08em] text-teal-800 sm:tracking-[0.1em]"
    : "min-w-0 font-semibold uppercase leading-[1.15] tracking-[0.08em] fn-txt-muted sm:tracking-[0.1em]";
  // Scale down on narrow 2-col cards so long NPR figures stay on one line (≥320px).
  const kpiValueClass = light
    ? "min-w-0 whitespace-nowrap font-extrabold leading-[1.05] tracking-[-0.03em] text-slate-900 tabular-nums text-[13px] min-[360px]:text-[15px] min-[390px]:text-[16px] sm:text-[1.55rem] lg:text-[1.85rem]"
    : "min-w-0 whitespace-nowrap font-extrabold leading-[1.05] tracking-[-0.03em] fn-txt-kpi tabular-nums text-[13px] min-[360px]:text-[15px] min-[390px]:text-[16px] sm:text-[1.55rem] lg:text-[1.85rem]";
  const kpiMutedClass = light
    ? "min-w-0 font-medium leading-snug text-slate-600"
    : "min-w-0 font-medium leading-snug fn-txt-muted";

  const iconShell = light
    ? compact
      ? "grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-teal-600/15 text-teal-700 ring-1 ring-teal-600/25 sm:h-8 sm:w-8"
      : "grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-teal-600/15 text-teal-700 ring-1 ring-teal-600/25 sm:h-9 sm:w-9"
    : compact
      ? "grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/[0.08] fn-accent ring-1 ring-white/[0.12] sm:h-8 sm:w-8"
      : "grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.08] fn-accent ring-1 ring-white/[0.12] sm:h-9 sm:w-9";

  const trendColor =
    deltaLabel && !deltaPositive
      ? light
        ? "text-rose-600"
        : "text-rose-300"
      : deltaLabel && deltaPositive
        ? light
          ? "text-teal-700"
          : "fn-accent"
        : light
          ? "text-slate-600"
          : "fn-txt-secondary";

  const trendRowClass = `inline-flex min-w-0 items-center gap-1 font-bold leading-snug ${trendColor} ${
    compact ? "text-[12px] sm:text-[13px]" : "text-[13px]"
  }`;

  return (
    <PremiumGlassCard
      clip={false}
      className={
        compact
          ? "flex min-h-[158px] w-full min-w-0 p-3.5 sm:min-h-[164px] sm:h-auto lg:min-w-[240px] xl:min-h-[168px]"
          : "flex min-h-[162px] w-full min-w-0 p-4 sm:h-auto lg:min-w-[240px] xl:min-h-[174px]"
      }
    >
      <div className="relative z-10 flex h-full flex-col">
        <div
          className={
            compact
              ? "grid h-full grid-rows-[auto_minmax(2.85rem,1fr)_auto] gap-2"
              : "grid h-full grid-rows-[auto_minmax(3rem,1fr)_auto] gap-2.5"
          }
        >
          {/* Top: icon + full title. */}
          <div className="flex min-w-0 items-start">
            <div className={`flex min-w-0 flex-1 items-center ${compact ? "gap-1.5" : "gap-2"}`}>
              <div className={iconShell}>
                <Icon
                  className={compact ? "h-3.5 w-3.5 sm:h-4 sm:w-4" : "h-4 w-4 sm:h-[18px] sm:w-[18px]"}
                  strokeWidth={2}
                />
              </div>
              <p className={`${kpiLabelClass} ${compact ? "text-[11px] sm:text-[12px]" : "text-[12px] sm:text-[13px]"}`} title={label}>
                {labelLines.map((line) => (
                  <span key={line} className="block whitespace-normal break-normal [overflow-wrap:normal] [word-break:normal]">
                    {line}
                  </span>
                ))}
              </p>
            </div>
          </div>

          {/* Middle: primary metric remains the visual focus and gets guaranteed vertical space. */}
          <div className={`flex flex-col justify-center ${compact ? "gap-1" : "gap-1.5"}`}>
            <p className={kpiValueClass} title={value}>
              {value}
            </p>

            <div className={compact ? "min-h-[1rem] sm:min-h-[1.1rem]" : "min-h-[1.1rem]"}>
              {secondaryText ? (
                <p className={`${kpiMutedClass} ${compact ? "break-words text-[12px] sm:text-[13px]" : "break-words text-[13px]"}`}>
                  {secondaryText}
                </p>
              ) : null}
            </div>

            {/* Reserve progress row height for consistent rhythm */}
            <div className={`flex items-center ${compact ? "min-h-[8px] sm:min-h-[10px]" : "min-h-[12px]"}`}>
              {hasProgress ? (
                <div className="w-full space-y-0.5">
                  <div
                    className={
                      compact
                        ? "h-1 overflow-hidden rounded-full bg-slate-200/90 ring-1 ring-slate-300/80 dark:bg-white/[0.12] dark:ring-white/[0.08]"
                        : "h-1.5 overflow-hidden rounded-full bg-slate-200/90 ring-1 ring-slate-300/80 dark:bg-white/[0.12] dark:ring-white/[0.08]"
                    }
                  >
                    <div
                      className="h-full rounded-full bg-teal-500 transition-all duration-500 dark:bg-[#34d399]"
                      style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </div>
          <div
            className={
              compact
                ? "flex flex-col gap-0.5 border-t border-slate-200/80 pt-1.5 dark:border-white/[0.1]"
                : "flex flex-col gap-1 border-t border-slate-200/80 pt-1.5 dark:border-white/[0.1]"
            }
          >
            <p className={trendRowClass}>
              <TrendingUp
                className={`shrink-0 ${deltaLabel && !deltaPositive ? "rotate-180" : ""} ${
                  compact ? "h-3 w-3 sm:h-3.5 sm:w-3.5" : "h-3.5 w-3.5 sm:h-4 sm:w-4"
                }`}
              />
              <span className="min-w-0 break-words">{trendText}</span>
            </p>
            <div
              className={
                compact
                  ? `min-h-[1rem] break-words text-[12px] leading-snug sm:text-[13px] ${kpiMutedClass}`
                  : `min-h-[1.1rem] break-words text-[13px] leading-snug ${kpiMutedClass}`
              }
            >
              {footer ?? <div className={compact ? "min-h-[0.875rem]" : "min-h-[1.125rem] sm:min-h-[1.25rem]"} aria-hidden />}
            </div>
          </div>
        </div>
      </div>
    </PremiumGlassCard>
  );
}
