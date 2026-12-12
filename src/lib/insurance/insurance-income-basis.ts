/**
 * Stable income basis for Insurance Engine V2.
 * Reuses PR #122 actual-income aggregation — never projects frequency across months.
 */

import type { CashflowDashboardState, IncomeEntry } from "@/components/cashflow/types";
import {
  actualIncomeMonthKey,
  entryAppliesToMonth,
  entryMonthlyAmount,
  sumActualIncomeForMonth,
} from "@/lib/cashflow/actual-income";
import { normalizeIncomeType } from "@/lib/cashflow/income-types";

export type MonthIncomeStatus = "missing" | "confirmed_zero" | "partial" | "confirmed";

export type MonthIncomePoint = {
  monthKey: string;
  totalActualNpr: number;
  stableActualNpr: number;
  bonusExcludedNpr: number;
  status: MonthIncomeStatus;
  entryCount: number;
};

export type StableIncomeBasis = {
  asOfMonthKey: string;
  reportingPeriodLabel: string;
  monthKeys: string[];
  months: MonthIncomePoint[];
  /** Trailing-12 sum of actual income (all types, PR #122). */
  trailing12TotalActualNpr: number;
  /** Trailing-12 sum excluding one-time bonuses. */
  trailing12StableTotalNpr: number;
  /** Count of months with at least one dated income entry. */
  monthsWithRecords: number;
  /** Count of months with no dated income entries in the window. */
  missingMonths: number;
  /** Count of months with entries totaling zero after filters. */
  confirmedZeroMonths: number;
  /**
   * Stable average monthly income = stable total / months with records.
   * null when no months have records (do not invent a single-month annualization).
   */
  stableAverageMonthlyNpr: number | null;
  /** True when only one calendar month has records — average is that month, not annualized. */
  singleMonthOnly: boolean;
  sourceLabel: string;
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function trailingMonthKeys(asOf: Date = new Date(), count = 12): string[] {
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(asOf.getFullYear(), asOf.getMonth() - i, 1);
    keys.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
  }
  return keys;
}

/** One-time bonus amounts excluded from stable income. */
export function isExcludedBonusEntry(entry: IncomeEntry): boolean {
  const type = normalizeIncomeType(entry.incomeType);
  if (type === "bonus") return true;
  return false;
}

export function stableEntryMonthlyAmount(
  entry: IncomeEntry,
  monthKey: string,
  asOf: Date = new Date(),
): number {
  if (!entryAppliesToMonth(entry, monthKey, asOf)) return 0;
  if (isExcludedBonusEntry(entry)) return 0;
  return entryMonthlyAmount(entry, monthKey, asOf);
}

export function sumStableIncomeForMonth(
  state: CashflowDashboardState,
  monthKey: string,
  asOf: Date = new Date(),
): { stableNpr: number; bonusExcludedNpr: number; entryCount: number } {
  const entries = state.incomeEntries ?? [];
  let stableNpr = 0;
  let bonusExcludedNpr = 0;
  let entryCount = 0;
  for (const entry of entries) {
    if (!entryAppliesToMonth(entry, monthKey, asOf)) continue;
    entryCount += 1;
    const full = entryMonthlyAmount(entry, monthKey, asOf);
    if (isExcludedBonusEntry(entry)) {
      bonusExcludedNpr += full;
      continue;
    }
    stableNpr += full;
  }
  // Legacy undated buckets only when no dated ledger — treat as stable (no bonus split).
  if (entries.length === 0 && monthKey === actualIncomeMonthKey(asOf)) {
    const legacy = sumActualIncomeForMonth(state, monthKey, asOf);
    return { stableNpr: legacy, bonusExcludedNpr: 0, entryCount: legacy > 0 ? 1 : 0 };
  }
  return { stableNpr, bonusExcludedNpr, entryCount };
}

function classifyMonth(entryCount: number, totalActualNpr: number): MonthIncomeStatus {
  if (entryCount === 0) return "missing";
  if (totalActualNpr <= 0) return "confirmed_zero";
  // Partial: mid-month window still open for current month with little data — soft signal only.
  return "confirmed";
}

export function computeStableIncomeBasis(
  state: CashflowDashboardState,
  asOf: Date = new Date(),
): StableIncomeBasis {
  const monthKeys = trailingMonthKeys(asOf, 12);
  const asOfMonthKey = actualIncomeMonthKey(asOf);
  const months: MonthIncomePoint[] = monthKeys.map((monthKey) => {
    const totalActualNpr = sumActualIncomeForMonth(state, monthKey, asOf);
    const { stableNpr, bonusExcludedNpr, entryCount } = sumStableIncomeForMonth(state, monthKey, asOf);
    let status = classifyMonth(entryCount, totalActualNpr);
    // Mark current month as partial when it has records but is not a full calendar month yet.
    if (status === "confirmed" && monthKey === asOfMonthKey && asOf.getDate() < 28) {
      status = "partial";
    }
    return {
      monthKey,
      totalActualNpr,
      stableActualNpr: stableNpr,
      bonusExcludedNpr,
      status,
      entryCount,
    };
  });

  const trailing12TotalActualNpr = months.reduce((s, m) => s + m.totalActualNpr, 0);
  const trailing12StableTotalNpr = months.reduce((s, m) => s + m.stableActualNpr, 0);
  const monthsWithRecords = months.filter((m) => m.entryCount > 0).length;
  const missingMonths = months.filter((m) => m.status === "missing").length;
  const confirmedZeroMonths = months.filter((m) => m.status === "confirmed_zero").length;

  const recordedMonths = months.filter((m) => m.entryCount > 0);
  const stableAverageMonthlyNpr =
    recordedMonths.length > 0
      ? Math.round(recordedMonths.reduce((s, m) => s + m.stableActualNpr, 0) / recordedMonths.length)
      : null;

  const first = monthKeys[0];
  const last = monthKeys[monthKeys.length - 1];
  const reportingPeriodLabel = `${first} → ${last}`;

  return {
    asOfMonthKey,
    reportingPeriodLabel,
    monthKeys,
    months,
    trailing12TotalActualNpr,
    trailing12StableTotalNpr,
    monthsWithRecords,
    missingMonths,
    confirmedZeroMonths,
    stableAverageMonthlyNpr,
    singleMonthOnly: monthsWithRecords === 1,
    sourceLabel: "Cashflow actual income (PR #122) · trailing 12 months · bonuses excluded",
  };
}
