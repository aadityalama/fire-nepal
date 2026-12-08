/**
 * Authoritative Expense Command Center aggregation.
 *
 * Reporting-date semantics:
 * - Period attribution uses the expense/transaction date (`expense.date`), never `paidAt`.
 * - Marking a historical expense as paid must not move it into the current calendar month.
 * - Only expenses with `meta.paidAt` (and not cancelled) count toward paid totals.
 *
 * Amounts are stored as NPR base (existing currency conversion normalizes at write time).
 */

import { expenseMonthKey } from "@/lib/expense-utils";
import type { Expense } from "@/lib/expense-utils";
import {
  isEligibleLivingExpenseCategory,
  normalizeFinanceCategory,
  type FinanceCategoryId,
} from "@/lib/finance/categories";
import type { ExpenseWorkspaceMeta } from "@/lib/expense-workspace-ui";

function parseIsoDate(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function dayDiff(from: Date, to: Date) {
  const ms = startOfDay(to).getTime() - startOfDay(from).getTime();
  return Math.round(ms / 86_400_000);
}

function expenseDueDate(expense: Expense, meta?: ExpenseWorkspaceMeta) {
  return meta?.dueDate ?? expense.date;
}

export type ExpenseReportingPeriodMode = "monthly" | "yearly" | "all_time";

export type ExpenseReportingPeriod = {
  mode: ExpenseReportingPeriodMode;
  /** YYYY-MM when mode is monthly */
  monthKey: string;
  /** Calendar year when mode is yearly or monthly */
  year: number;
  label: string;
};

export type PaidExpenseRow = {
  expense: Expense;
  meta: ExpenseWorkspaceMeta | undefined;
  /** YYYY-MM from expense.date (reporting month) */
  monthKey: string;
  amountNpr: number;
  category: FinanceCategoryId;
  isInvestmentTransfer: boolean;
  isSavingsTransfer: boolean;
  isEmergencyContribution: boolean;
  /** Counts toward Budget Planner remaining/usage comparisons */
  isBudgetApplicable: boolean;
};

export type CategorySpendRow = {
  category: FinanceCategoryId;
  totalNpr: number;
  transactionCount: number;
  shareOfCashOutflows: number;
};

export type MonthlyBreakdownRow = {
  monthKey: string;
  monthIndex: number; // 1-12
  monthLabel: string;
  shortLabel: string;
  totalPaidNpr: number;
  paidTransactionCount: number;
  budgetApplicablePaidNpr: number;
  investmentTransferNpr: number;
  emergencyContributionNpr: number;
  savingsTransferNpr: number;
};

export type ExpenseDashboardAggregation = {
  period: ExpenseReportingPeriod;
  /** All paid cash outflows in period (includes investment / savings / emergency) */
  totalPaidCashOutflowsNpr: number;
  paidTransactionCount: number;
  dailyAverageNpr: number;
  /** Days used for daily average denominator */
  dailyAverageDays: number;
  categoryBreakdown: CategorySpendRow[];
  /** Paid spending used for budget remaining / usage (excludes Investment + Savings transfers) */
  budgetApplicablePaidNpr: number;
  investmentTransferNpr: number;
  emergencyContributionNpr: number;
  savingsTransferNpr: number;
  monthlyBudgetNpr: number | null;
  /**
   * Yearly budget: sum of applicable monthly budgets when historical months are known.
   * When only the current planner monthly total exists, this is an estimate (monthly × months).
   */
  yearlyBudgetNpr: number | null;
  yearlyBudgetIsEstimate: boolean;
  budgetUsagePercent: number | null;
  remainingBudgetNpr: number | null;
  pendingPaymentsNpr: number;
  pendingPaymentsCount: number;
  overduePaymentsNpr: number;
  overduePaymentsCount: number;
  /** Jan–Dec rows for the selected year (yearly / monthly context) or span covering paid history */
  monthlyBreakdown: MonthlyBreakdownRow[];
  paidExpenses: PaidExpenseRow[];
  hasLoaded: boolean;
};

const MONTH_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function currentExpenseMonthKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function buildExpenseReportingPeriod(input: {
  mode: ExpenseReportingPeriodMode;
  monthKey?: string;
  year?: number;
  now?: Date;
}): ExpenseReportingPeriod {
  const now = input.now ?? new Date();
  const fallbackMonth = currentExpenseMonthKey(now);
  const monthKey = input.monthKey && /^\d{4}-\d{2}$/.test(input.monthKey) ? input.monthKey : fallbackMonth;
  const [mkYear, mkMonth] = monthKey.split("-").map(Number);
  const year = Number.isFinite(input.year) ? Number(input.year) : mkYear || now.getFullYear();

  if (input.mode === "monthly") {
    return {
      mode: "monthly",
      monthKey,
      year: mkYear,
      label: `${MONTH_LONG[mkMonth - 1] ?? "Month"} ${mkYear}`,
    };
  }

  if (input.mode === "yearly") {
    return {
      mode: "yearly",
      monthKey: `${year}-01`,
      year,
      label: `Year ${year}`,
    };
  }

  return {
    mode: "all_time",
    monthKey: fallbackMonth,
    year: now.getFullYear(),
    label: "All Time",
  };
}

export function shiftExpenseMonthKey(monthKey: string, deltaMonths: number): string {
  const [year, month] = monthKey.split("-").map(Number);
  const date = new Date(year, month - 1 + deltaMonths, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** NPR base amount — expenses are normalized at write time via existing conversion architecture. */
export function expenseAmountNpr(expense: Expense): number {
  const amount = typeof expense.amount === "number" && Number.isFinite(expense.amount) ? expense.amount : 0;
  return Math.max(0, amount);
}

export function isExpensePaid(meta: ExpenseWorkspaceMeta | undefined): boolean {
  return Boolean(meta?.paidAt) && !meta?.cancelled;
}

export function isExpenseCancelled(meta: ExpenseWorkspaceMeta | undefined): boolean {
  return Boolean(meta?.cancelled);
}

/**
 * Budget-applicable paid spend excludes Investment and Savings transfers
 * (capital movements). Emergency contributions remain budget-applicable because
 * Budget Planner stores Emergency Fund rows in the authoritative monthly total.
 */
export function isBudgetApplicableCategory(category: string): boolean {
  const id = normalizeFinanceCategory(category);
  return id !== "Investment" && id !== "Savings";
}

export function expenseInReportingPeriod(expense: Expense, period: ExpenseReportingPeriod): boolean {
  const monthKey = expenseMonthKey(expense.date);
  if (period.mode === "monthly") return monthKey === period.monthKey;
  if (period.mode === "yearly") return monthKey.startsWith(`${period.year}-`);
  return true;
}

export function toPaidExpenseRow(
  expense: Expense,
  metaMap: Record<number, ExpenseWorkspaceMeta>,
): PaidExpenseRow | null {
  const meta = metaMap[expense.id];
  if (!isExpensePaid(meta)) return null;
  const category = normalizeFinanceCategory(expense.category);
  return {
    expense,
    meta,
    monthKey: expenseMonthKey(expense.date),
    amountNpr: expenseAmountNpr(expense),
    category,
    isInvestmentTransfer: category === "Investment",
    isSavingsTransfer: category === "Savings",
    isEmergencyContribution: category === "Emergency",
    isBudgetApplicable: isBudgetApplicableCategory(category),
  };
}

function daysInMonth(year: number, monthIndex1to12: number): number {
  return new Date(year, monthIndex1to12, 0).getDate();
}

function dailyAverageDenominator(period: ExpenseReportingPeriod, now = new Date()): number {
  if (period.mode === "monthly") {
    const [year, month] = period.monthKey.split("-").map(Number);
    const isCurrent =
      year === now.getFullYear() && month === now.getMonth() + 1;
    if (isCurrent) return Math.max(1, now.getDate());
    // Past / future complete months use full month length (future still 1 to avoid div0 noise)
    const dim = daysInMonth(year, month);
    const monthStart = new Date(year, month - 1, 1);
    if (monthStart > now) return Math.max(1, now.getDate());
    return Math.max(1, dim);
  }

  if (period.mode === "yearly") {
    const start = new Date(period.year, 0, 1);
    const endExclusive = new Date(period.year + 1, 0, 1);
    if (now < start) return 1;
    const end = now < endExclusive ? startOfDay(now) : new Date(period.year, 11, 31);
    const diff = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
    return Math.max(1, diff);
  }

  // All time — caller may refine with first/last paid dates; default calendar year-to-date days
  const start = new Date(now.getFullYear(), 0, 1);
  const diff = Math.round((startOfDay(now).getTime() - start.getTime()) / 86_400_000) + 1;
  return Math.max(1, diff);
}

function allTimeDailyAverageDays(paidRows: PaidExpenseRow[], now = new Date()): number {
  if (paidRows.length === 0) return dailyAverageDenominator(buildExpenseReportingPeriod({ mode: "all_time", now }), now);
  let min = paidRows[0]!.expense.date;
  let max = paidRows[0]!.expense.date;
  for (const row of paidRows) {
    if (row.expense.date < min) min = row.expense.date;
    if (row.expense.date > max) max = row.expense.date;
  }
  const start = parseIsoDate(min);
  const endCandidate = parseIsoDate(max);
  if (!start || !endCandidate) return 1;
  const end = endCandidate > now ? startOfDay(now) : endCandidate;
  const diff = Math.round((startOfDay(end).getTime() - startOfDay(start).getTime()) / 86_400_000) + 1;
  return Math.max(1, diff);
}

export function buildMonthlyBreakdownForYear(
  paidRows: PaidExpenseRow[],
  year: number,
): MonthlyBreakdownRow[] {
  const byMonth = new Map<string, PaidExpenseRow[]>();
  for (let m = 1; m <= 12; m += 1) {
    byMonth.set(`${year}-${String(m).padStart(2, "0")}`, []);
  }
  for (const row of paidRows) {
    if (!row.monthKey.startsWith(`${year}-`)) continue;
    const bucket = byMonth.get(row.monthKey);
    if (bucket) bucket.push(row);
  }

  return Array.from({ length: 12 }, (_, index) => {
    const monthIndex = index + 1;
    const monthKey = `${year}-${String(monthIndex).padStart(2, "0")}`;
    const rows = byMonth.get(monthKey) ?? [];
    return {
      monthKey,
      monthIndex,
      monthLabel: `${MONTH_LONG[index]} ${year}`,
      shortLabel: MONTH_SHORT[index]!,
      totalPaidNpr: rows.reduce((sum, row) => sum + row.amountNpr, 0),
      paidTransactionCount: rows.length,
      budgetApplicablePaidNpr: rows
        .filter((row) => row.isBudgetApplicable)
        .reduce((sum, row) => sum + row.amountNpr, 0),
      investmentTransferNpr: rows
        .filter((row) => row.isInvestmentTransfer)
        .reduce((sum, row) => sum + row.amountNpr, 0),
      emergencyContributionNpr: rows
        .filter((row) => row.isEmergencyContribution)
        .reduce((sum, row) => sum + row.amountNpr, 0),
      savingsTransferNpr: rows
        .filter((row) => row.isSavingsTransfer)
        .reduce((sum, row) => sum + row.amountNpr, 0),
    };
  });
}

export function buildCategoryBreakdown(paidRows: PaidExpenseRow[]): CategorySpendRow[] {
  const cashTotal = paidRows.reduce((sum, row) => sum + row.amountNpr, 0);
  const map = new Map<FinanceCategoryId, { totalNpr: number; transactionCount: number }>();
  for (const row of paidRows) {
    const current = map.get(row.category) ?? { totalNpr: 0, transactionCount: 0 };
    current.totalNpr += row.amountNpr;
    current.transactionCount += 1;
    map.set(row.category, current);
  }
  return [...map.entries()]
    .map(([category, stats]) => ({
      category,
      totalNpr: stats.totalNpr,
      transactionCount: stats.transactionCount,
      shareOfCashOutflows: cashTotal > 0 ? stats.totalNpr / cashTotal : 0,
    }))
    .sort((a, b) => b.totalNpr - a.totalNpr);
}

export type AggregateExpenseDashboardInput = {
  expenses: Expense[];
  metaMap: Record<number, ExpenseWorkspaceMeta>;
  period: ExpenseReportingPeriod;
  /** Authoritative Budget Planner monthly total (normalized). */
  monthlyBudgetNpr: number | null;
  /**
   * Optional map of YYYY-MM → monthly budget for historical yearly aggregation.
   * When missing, yearly budget is labeled as an estimate (monthly × months in year elapsed/full).
   */
  historicalMonthlyBudgets?: Record<string, number>;
  now?: Date;
  /** When false, callers can show loading UI instead of a misleading zero. */
  hasLoaded?: boolean;
};

export function aggregateExpenseDashboard(input: AggregateExpenseDashboardInput): ExpenseDashboardAggregation {
  const now = input.now ?? new Date();
  const hasLoaded = input.hasLoaded !== false;
  const period = input.period;

  const paidInPeriod: PaidExpenseRow[] = [];
  for (const expense of input.expenses) {
    if (!expenseInReportingPeriod(expense, period)) continue;
    const row = toPaidExpenseRow(expense, input.metaMap);
    if (row) paidInPeriod.push(row);
  }

  // Deduplicate by expense id (guards against double-counting recurring clones / payment history noise)
  const seen = new Set<number>();
  const paidUnique = paidInPeriod.filter((row) => {
    if (seen.has(row.expense.id)) return false;
    seen.add(row.expense.id);
    return true;
  });

  const totalPaidCashOutflowsNpr = paidUnique.reduce((sum, row) => sum + row.amountNpr, 0);
  const budgetApplicablePaidNpr = paidUnique
    .filter((row) => row.isBudgetApplicable)
    .reduce((sum, row) => sum + row.amountNpr, 0);
  const investmentTransferNpr = paidUnique
    .filter((row) => row.isInvestmentTransfer)
    .reduce((sum, row) => sum + row.amountNpr, 0);
  const emergencyContributionNpr = paidUnique
    .filter((row) => row.isEmergencyContribution)
    .reduce((sum, row) => sum + row.amountNpr, 0);
  const savingsTransferNpr = paidUnique
    .filter((row) => row.isSavingsTransfer)
    .reduce((sum, row) => sum + row.amountNpr, 0);

  const dailyAverageDays =
    period.mode === "all_time"
      ? allTimeDailyAverageDays(paidUnique, now)
      : dailyAverageDenominator(period, now);
  const dailyAverageNpr =
    totalPaidCashOutflowsNpr > 0 ? Math.round(totalPaidCashOutflowsNpr / dailyAverageDays) : 0;

  let pendingPaymentsNpr = 0;
  let pendingPaymentsCount = 0;
  let overduePaymentsNpr = 0;
  let overduePaymentsCount = 0;

  for (const expense of input.expenses) {
    if (!expenseInReportingPeriod(expense, period)) continue;
    const meta = input.metaMap[expense.id];
    if (isExpenseCancelled(meta) || isExpensePaid(meta)) continue;
    const amount = expenseAmountNpr(expense);
    const due = parseIsoDate(expenseDueDate(expense, meta));
    const overdue = due ? dayDiff(now, due) < 0 : false;
    if (overdue) {
      overduePaymentsNpr += amount;
      overduePaymentsCount += 1;
    } else {
      pendingPaymentsNpr += amount;
      pendingPaymentsCount += 1;
    }
  }

  const monthlyBudgetNpr =
    input.monthlyBudgetNpr != null && Number.isFinite(input.monthlyBudgetNpr) && input.monthlyBudgetNpr > 0
      ? input.monthlyBudgetNpr
      : null;

  let yearlyBudgetNpr: number | null = null;
  let yearlyBudgetIsEstimate = false;

  if (period.mode === "yearly" || period.mode === "all_time") {
    const year = period.mode === "yearly" ? period.year : now.getFullYear();
    const hist = input.historicalMonthlyBudgets ?? {};
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
    const known = months
      .map((key) => hist[key])
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
    if (known.length > 0) {
      yearlyBudgetNpr = known.reduce((sum, value) => sum + value, 0);
      yearlyBudgetIsEstimate = known.length < 12;
    } else if (monthlyBudgetNpr != null) {
      const monthsInYear =
        year === now.getFullYear() ? Math.max(1, now.getMonth() + 1) : year < now.getFullYear() ? 12 : 1;
      yearlyBudgetNpr = monthlyBudgetNpr * monthsInYear;
      yearlyBudgetIsEstimate = true;
    }
  }

  // All Time mixes unbounded history with a single-year budget basis — leave usage/remaining unset.
  const budgetBasis =
    period.mode === "monthly" ? monthlyBudgetNpr : period.mode === "yearly" ? yearlyBudgetNpr : null;

  const budgetUsagePercent =
    budgetBasis != null && budgetBasis > 0
      ? Math.round((budgetApplicablePaidNpr / budgetBasis) * 100)
      : null;
  const remainingBudgetNpr =
    budgetBasis != null && budgetBasis > 0 ? Math.max(0, budgetBasis - budgetApplicablePaidNpr) : null;

  const breakdownYear =
    period.mode === "monthly" || period.mode === "yearly" ? period.year : now.getFullYear();

  // Always build Jan–Dec from year-wide paid rows (deduped), not the period-filtered subset.
  const yearPaidSeen = new Set<number>();
  const yearPaidRows: PaidExpenseRow[] = [];
  for (const expense of input.expenses) {
    const row = toPaidExpenseRow(expense, input.metaMap);
    if (!row || !row.monthKey.startsWith(`${breakdownYear}-`)) continue;
    if (yearPaidSeen.has(row.expense.id)) continue;
    yearPaidSeen.add(row.expense.id);
    yearPaidRows.push(row);
  }
  const monthlyBreakdown = buildMonthlyBreakdownForYear(yearPaidRows, breakdownYear);

  return {
    period,
    totalPaidCashOutflowsNpr,
    paidTransactionCount: paidUnique.length,
    dailyAverageNpr,
    dailyAverageDays,
    categoryBreakdown: buildCategoryBreakdown(paidUnique),
    budgetApplicablePaidNpr,
    investmentTransferNpr,
    emergencyContributionNpr,
    savingsTransferNpr,
    monthlyBudgetNpr,
    yearlyBudgetNpr,
    yearlyBudgetIsEstimate,
    budgetUsagePercent,
    remainingBudgetNpr,
    pendingPaymentsNpr,
    pendingPaymentsCount,
    overduePaymentsNpr,
    overduePaymentsCount,
    monthlyBreakdown,
    paidExpenses: paidUnique,
    hasLoaded,
  };
}

/** Living-spend helper retained for insights / FIRE corpus alignment. */
export function livingPaidTotalNpr(rows: PaidExpenseRow[]): number {
  return rows
    .filter((row) => isEligibleLivingExpenseCategory(row.category))
    .reduce((sum, row) => sum + row.amountNpr, 0);
}

export function unpaidExpenseDueDate(expense: Expense, meta?: ExpenseWorkspaceMeta): string {
  return expenseDueDate(expense, meta);
}
