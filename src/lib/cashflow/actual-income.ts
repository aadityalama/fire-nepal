/**
 * Unified actual-income aggregation for Cashflow, Finance History, trend charts,
 * savings rate, MoM comparisons, and AI insight consumers.
 *
 * Confirmed income rules:
 * - An income entry counts only in the calendar month of its received `date`.
 * - Frequency never projects a record into other months (no recurring-template fill).
 * - Future-dated entries (after `asOf`) never count in reports.
 * - Months after the `asOf` calendar month never receive income.
 * - Weekly entries convert to a ~4-week monthly equivalent in their received month only.
 * - Legacy undated income keys count only when there are no `incomeEntries`, and only
 *   for the current (`asOf`) month — never on top of dated entries.
 */

import type { CashflowDashboardState, IncomeEntry } from "@/components/cashflow/types";
import {
  CASHFLOW_INCOME_TYPES,
  normalizeIncomeType,
  type CashflowIncomeTypeId,
  type IncomeFrequency,
} from "@/lib/cashflow/income-types";

function finiteNonNeg(n: number | undefined): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return 0;
  return Math.max(0, n);
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function actualIncomeMonthKey(now = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
}

export function incomeEntryReceivedMonth(entry: Pick<IncomeEntry, "date">): string {
  if (entry.date && /^\d{4}-\d{2}/.test(entry.date)) return entry.date.slice(0, 7);
  return "";
}

function resolveFrequency(entry: IncomeEntry): IncomeFrequency {
  return entry.frequency ?? (entry.repeatMonthly ? "monthly" : "once");
}

/**
 * Whether a recorded income entry is confirmed actual income for `monthKey`.
 * Uses the received date only — frequency is metadata, not a projection engine.
 */
export function entryAppliesToMonth(
  entry: IncomeEntry,
  monthKey: string,
  asOf: Date = new Date(),
): boolean {
  if (!entry.date || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) return false;
  const asOfMonth = actualIncomeMonthKey(asOf);
  if (monthKey > asOfMonth) return false;
  if (entry.date > toIsoDate(asOf)) return false;
  return entry.date.startsWith(monthKey);
}

/**
 * Amount this income entry contributes to a calendar month's confirmed total.
 * Weekly → ~4 weeks in the received month; all other frequencies use the recorded amount
 * in the received month only.
 */
export function entryMonthlyAmount(
  entry: IncomeEntry,
  monthKey: string,
  asOf: Date = new Date(),
): number {
  if (!entryAppliesToMonth(entry, monthKey, asOf)) return 0;
  const frequency = resolveFrequency(entry);
  const amount = finiteNonNeg(entry.amount);
  if (frequency === "weekly") return Math.round(amount * 4);
  return amount;
}

export function sumLegacyIncome(state: CashflowDashboardState): number {
  const keys = [
    "salary",
    "overtime",
    "rentalIncome",
    "dividendIncome",
    "depositInterestIncome",
    "freelanceIncome",
    "businessIncome",
    "socialMediaIncome",
  ] as const;
  return keys.reduce((acc, k) => acc + finiteNonNeg(state.income[k]), 0);
}

/** Dated income entries confirmed for the month (excludes legacy map). */
export function sumIncomeEntriesForMonth(
  state: CashflowDashboardState,
  monthKey: string,
  asOf: Date = new Date(),
): number {
  return (state.incomeEntries ?? []).reduce(
    (acc, entry) => acc + entryMonthlyAmount(entry, monthKey, asOf),
    0,
  );
}

/**
 * Same total Income Sources cards show for the month (dated entries only).
 * Kept for KPI ↔ card parity.
 */
export function sumVisibleIncomeSourcesForMonth(
  state: CashflowDashboardState,
  monthKey: string,
  asOf: Date = new Date(),
): number {
  return (state.incomeEntries ?? [])
    .filter((entry) => entryAppliesToMonth(entry, monthKey, asOf))
    .reduce((acc, entry) => acc + entryMonthlyAmount(entry, monthKey, asOf), 0);
}

/**
 * Canonical actual income for a calendar month — shared by Cashflow, History, charts, AI.
 */
export function sumActualIncomeForMonth(
  state: CashflowDashboardState,
  monthKey: string,
  asOf: Date = new Date(),
): number {
  const entries = state.incomeEntries ?? [];
  const fromEntries = sumIncomeEntriesForMonth(state, monthKey, asOf);
  // Legacy undated buckets only when no dated ledger exists (avoid double-count).
  if (entries.length === 0 && monthKey === actualIncomeMonthKey(asOf)) {
    return fromEntries + sumLegacyIncome(state);
  }
  return fromEntries;
}

export function sumIncomeByTypeForMonth(
  state: CashflowDashboardState,
  monthKey: string,
  incomeType: IncomeEntry["incomeType"],
  asOf: Date = new Date(),
): number {
  const canonical = normalizeIncomeType(incomeType);
  return (state.incomeEntries ?? []).reduce((acc, entry) => {
    if (normalizeIncomeType(entry.incomeType) !== canonical) return acc;
    return acc + entryMonthlyAmount(entry, monthKey, asOf);
  }, 0);
}

export type ActualIncomeSourceBreakdownItem = {
  source: CashflowIncomeTypeId | "legacy";
  label: string;
  amount: number;
};

/**
 * Category breakdown for a reporting window using the same actual-income engine
 * as totals. Hides zero categories. Sum of amounts always equals
 * `sumActualIncomeForMonths` for the same inputs (when no legacy-only path).
 */
export function sumActualIncomeBySourceForMonths(
  state: CashflowDashboardState,
  monthKeys: string[],
  asOf: Date = new Date(),
): ActualIncomeSourceBreakdownItem[] {
  const bySource = new Map<CashflowIncomeTypeId | "legacy", number>();
  const entries = state.incomeEntries ?? [];

  for (const monthKey of monthKeys) {
    for (const entry of entries) {
      const amount = entryMonthlyAmount(entry, monthKey, asOf);
      if (amount <= 0) continue;
      const source = normalizeIncomeType(entry.incomeType);
      bySource.set(source, (bySource.get(source) ?? 0) + amount);
    }
    if (entries.length === 0 && monthKey === actualIncomeMonthKey(asOf)) {
      const legacy = sumActualIncomeForMonth(state, monthKey, asOf);
      if (legacy > 0) bySource.set("legacy", (bySource.get("legacy") ?? 0) + legacy);
    }
  }

  return Array.from(bySource.entries())
    .map(([source, amount]) => ({
      source,
      label:
        source === "legacy"
          ? "Legacy income"
          : (CASHFLOW_INCOME_TYPES.find((t) => t.id === source)?.label ?? source),
      amount,
    }))
    .filter((item) => item.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

export function sumActualIncomeForMonths(
  state: CashflowDashboardState,
  monthKeys: string[],
  asOf: Date = new Date(),
): number {
  return monthKeys.reduce((acc, mk) => acc + sumActualIncomeForMonth(state, mk, asOf), 0);
}
