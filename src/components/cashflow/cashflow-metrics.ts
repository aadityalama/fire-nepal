import type { CashflowDashboardState, ExpenseCategoryKey, IncomeEntry } from "@/components/cashflow/types";
import type { Expense } from "@/lib/expense-utils";
import {
  actualIncomeMonthKey,
  entryAppliesToMonth as entryAppliesToMonthAsOf,
  entryMonthlyAmount as entryMonthlyAmountAsOf,
  sumActualIncomeForMonth,
  sumIncomeEntriesForMonth as sumIncomeEntriesForMonthAsOf,
  sumVisibleIncomeSourcesForMonth as sumVisibleIncomeSourcesForMonthAsOf,
} from "@/lib/cashflow/actual-income";

export {
  actualIncomeMonthKey,
  incomeEntryReceivedMonth,
  sumActualIncomeBySourceForMonths,
  sumActualIncomeForMonth,
  sumActualIncomeForMonths,
  sumIncomeByTypeForMonth,
  sumLegacyIncome,
  toIsoDate,
} from "@/lib/cashflow/actual-income";

function finiteNonNeg(n: number | undefined): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return 0;
  return Math.max(0, n);
}

export function currentMonthKey(now = new Date()): string {
  return actualIncomeMonthKey(now);
}

/**
 * Whether a recorded income entry is confirmed actual income for `monthKey`.
 * Frequency is metadata only — never projects recurring templates across months.
 */
export function entryAppliesToMonth(entry: IncomeEntry, monthKey: string, asOf: Date = new Date()): boolean {
  return entryAppliesToMonthAsOf(entry, monthKey, asOf);
}

/**
 * Amount this income entry contributes to a calendar month's cashflow total.
 * Must match what Income Sources cards show for that month:
 * - received-month attribution for every frequency
 * - weekly: ~4 weeks (monthly equivalent) in the received month only
 */
export function entryMonthlyAmount(entry: IncomeEntry, monthKey: string, asOf: Date = new Date()): number {
  return entryMonthlyAmountAsOf(entry, monthKey, asOf);
}

export function sumIncomeEntriesForMonth(
  state: CashflowDashboardState,
  monthKey = currentMonthKey(),
  asOf: Date = new Date(),
): number {
  return sumIncomeEntriesForMonthAsOf(state, monthKey, asOf);
}

/** Sum of period amounts for the same income entries Income Sources lists this month. */
export function sumVisibleIncomeSourcesForMonth(
  state: CashflowDashboardState,
  monthKey = currentMonthKey(),
  asOf: Date = new Date(),
): number {
  return sumVisibleIncomeSourcesForMonthAsOf(state, monthKey, asOf);
}

/** Canonical monthly income — dated actuals (+ legacy only when no dated entries). */
export function sumIncome(
  state: CashflowDashboardState,
  monthKey = currentMonthKey(),
  asOf: Date = new Date(),
): number {
  return sumActualIncomeForMonth(state, monthKey, asOf);
}

/** Sum expense transactions recorded in the Expense module for a calendar month. */
export function sumExpensesForMonth(expenses: Expense[], monthKey = currentMonthKey()): number {
  return expenses.reduce((acc, expense) => {
    if (!expense.date.startsWith(monthKey)) return acc;
    return acc + finiteNonNeg(expense.amount);
  }, 0);
}

/**
 * Living-expense total for FIRE corpus — excludes Investment, Savings, and Emergency
 * contribution categories (transfers / capital movements, not living spend).
 */
export function sumEligibleLivingExpensesForMonth(
  expenses: Expense[],
  monthKey = currentMonthKey(),
  isEligible: (category: string) => boolean = () => true,
): number {
  return expenses.reduce((acc, expense) => {
    if (!expense.date.startsWith(monthKey)) return acc;
    if (!isEligible(expense.category)) return acc;
    return acc + finiteNonNeg(expense.amount);
  }, 0);
}

export function sumExpenseCategories(state: CashflowDashboardState): number {
  const keys: ExpenseCategoryKey[] = [
    "rent",
    "food",
    "transportation",
    "familySupport",
    "emiLoans",
    "entertainment",
    "insurance",
  ];
  return keys.reduce((acc, k) => acc + finiteNonNeg(state.expenses[k]), 0);
}

/** Monthly outflows used for savings rate, runway, and investable cashflow. */
export function monthlyBurn(state: CashflowDashboardState, autoExpenseTotal?: number): number {
  if (typeof autoExpenseTotal === "number" && autoExpenseTotal > 0) return autoExpenseTotal;
  const o = finiteNonNeg(state.monthlyExpensesOverride);
  if (o > 0) return o;
  return sumExpenseCategories(state);
}

export function coverageMonths(state: CashflowDashboardState): number | null {
  const reserve = finiteNonNeg(state.emergencyCashReserve);
  const burn = monthlyBurn(state);
  if (burn <= 0) return null;
  return reserve / burn;
}

export function savingsRatePct(
  state: CashflowDashboardState,
  autoExpenseTotal?: number,
  monthKey = currentMonthKey(),
  asOf: Date = new Date(),
): number | null {
  const inc = sumIncome(state, monthKey, asOf);
  if (inc <= 0) return null;
  const burn = monthlyBurn(state, autoExpenseTotal);
  return ((inc - burn) / inc) * 100;
}

export function investableCashflow(
  state: CashflowDashboardState,
  autoExpenseTotal?: number,
  monthKey = currentMonthKey(),
  asOf: Date = new Date(),
): number {
  return sumIncome(state, monthKey, asOf) - monthlyBurn(state, autoExpenseTotal);
}

/**
 * Composite 0–100: mostly savings rate, with a boost for emergency runway (up to ~6 months fully reflected).
 * Not net-worth–based; pairs with the cashflow module only.
 */
export function fireSpeedScore(state: CashflowDashboardState): number | null {
  const sr = savingsRatePct(state);
  if (sr === null) return null;
  const cov = coverageMonths(state);
  const runwayPts = cov === null ? 0 : Math.min(25, (Math.min(cov, 12) / 12) * 25);
  const savingsPts = Math.min(75, Math.max(0, sr) * 0.75);
  return Math.round(Math.min(100, savingsPts + runwayPts));
}
