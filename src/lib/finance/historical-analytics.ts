/**
 * Pure historical finance aggregation for FireNepal analytics.
 * Derives income from cashflow snapshots and expenses from expense transaction rows.
 * Never fabricates values — empty periods are 0 / no data.
 */

import {
  currentMonthKey,
  entryAppliesToMonth,
  entryMonthlyAmount,
  incomeEntryReceivedMonth,
  sumActualIncomeForMonth,
} from "@/components/cashflow/cashflow-metrics";
import type { CashflowDashboardState, IncomeEntry } from "@/components/cashflow/types";
import {
  CASHFLOW_INCOME_TYPES,
  normalizeIncomeType,
  type CashflowIncomeTypeId,
} from "@/lib/cashflow/income-types";
import {
  FINANCE_CATEGORY_IDS,
  getFinanceCategoryLabel,
  normalizeFinanceCategory,
  type FinanceCategoryId,
} from "@/lib/finance/categories";
import type { ExpenseTransactionRow } from "@/lib/transaction-history-types";

export type HistoricalPeriodPreset =
  | "monthly"
  | "yearly"
  | "1y"
  | "2y"
  | "3y"
  | "4y"
  | "5y"
  | "current_month"
  | "previous_month"
  | "current_year"
  | "previous_year"
  | "custom";

export type MonthKey = string; // YYYY-MM
export type YearKey = string; // YYYY

/** Chart / list granularity — independent of the reporting date range. */
export type HistoricalChartGranularity = "month" | "year";

export type HistoricalMonthPoint = {
  key: MonthKey;
  label: string;
  shortLabel: string;
  income: number;
  expense: number;
  netCashflow: number;
  savings: number;
  hasData: boolean;
};

export type HistoricalYearPoint = {
  key: YearKey;
  label: string;
  income: number;
  expense: number;
  netCashflow: number;
  savings: number;
  hasData: boolean;
  monthsWithData: number;
};

export type CategoryBreakdownItem = {
  category: FinanceCategoryId;
  label: string;
  amount: number;
};

export type IncomeSourceBreakdownItem = {
  source: CashflowIncomeTypeId | "legacy";
  label: string;
  amount: number;
};

export type HistoricalSummary = {
  totalIncome: number;
  totalExpenses: number;
  netCashflow: number;
  savings: number;
  savingsRate: number | null;
  averageMonthlyIncome: number;
  averageMonthlyExpenses: number;
  highestIncomeMonth: HistoricalMonthPoint | null;
  highestExpenseMonth: HistoricalMonthPoint | null;
  monthsInRange: number;
  monthsWithData: number;
  hasAnyData: boolean;
};

export type PeriodDetail = {
  key: string;
  label: string;
  totalIncome: number;
  totalExpenses: number;
  netCashflow: number;
  expenseCategories: CategoryBreakdownItem[];
  incomeSources: IncomeSourceBreakdownItem[];
  transactionCount: number;
  largestExpense: { description: string; amount: number; date: string } | null;
  largestIncome: { description: string; amount: number; date: string } | null;
};

export type HistoricalRange = {
  startMonth: MonthKey;
  endMonth: MonthKey;
  monthKeys: MonthKey[];
  /** Human-readable active reporting window for the filter bar. */
  label: string;
};

export type ResolveHistoricalRangeOptions = {
  now?: Date;
  /** Calendar year for Monthly / Yearly presets. */
  selectedYear?: number;
  /** Calendar month 1–12 for Monthly preset. */
  selectedMonth?: number;
  customFrom?: string; // YYYY-MM-DD or YYYY-MM
  customTo?: string;
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function toMonthKey(date: Date): MonthKey {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

export function parseMonthKey(monthKey: MonthKey): { year: number; month: number } {
  const [y, m] = monthKey.split("-").map(Number);
  return { year: y || 1970, month: m || 1 };
}

export function addMonths(monthKey: MonthKey, delta: number): MonthKey {
  const { year, month } = parseMonthKey(monthKey);
  const d = new Date(year, month - 1 + delta, 1);
  return toMonthKey(d);
}

export function compareMonthKeys(a: MonthKey, b: MonthKey): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function formatMonthLabel(monthKey: MonthKey): string {
  const { year, month } = parseMonthKey(monthKey);
  return new Date(year, month - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}

export function formatMonthShortLabel(monthKey: MonthKey): string {
  const { year, month } = parseMonthKey(monthKey);
  const d = new Date(year, month - 1, 1);
  return `${d.toLocaleDateString("en-GB", { month: "short" })} ${String(year).slice(2)}`;
}

export function listMonthKeysInclusive(startMonth: MonthKey, endMonth: MonthKey): MonthKey[] {
  if (compareMonthKeys(startMonth, endMonth) > 0) return [];
  const keys: MonthKey[] = [];
  let cursor = startMonth;
  // Hard cap at 120 months to avoid runaway loops
  for (let i = 0; i < 120; i += 1) {
    keys.push(cursor);
    if (cursor === endMonth) break;
    cursor = addMonths(cursor, 1);
  }
  return keys;
}

function withRangeLabel(startMonth: MonthKey, endMonth: MonthKey, monthKeys: MonthKey[]): HistoricalRange {
  const label =
    startMonth === endMonth
      ? formatMonthLabel(startMonth)
      : `${formatMonthLabel(startMonth)} – ${formatMonthLabel(endMonth)}`;
  return { startMonth, endMonth, monthKeys, label };
}

function clampSelectedMonth(year: number, month: number, endMonth: MonthKey): MonthKey {
  const safeMonth = Number.isFinite(month) && month >= 1 && month <= 12 ? Math.trunc(month) : 1;
  const candidate = `${year}-${pad2(safeMonth)}`;
  if (compareMonthKeys(candidate, endMonth) > 0) return endMonth;
  return candidate;
}

/**
 * Authoritative reporting date-range resolver for Finance History.
 * Separates the selected reporting window from chart grouping/granularity.
 * All KPI cards and charts must share this range's `monthKeys`.
 */
export function resolveHistoricalRange(
  preset: HistoricalPeriodPreset,
  options?: ResolveHistoricalRangeOptions,
): HistoricalRange {
  const now = options?.now ?? new Date();
  const endMonth = toMonthKey(now);
  const year = options?.selectedYear ?? now.getFullYear();

  const monthFromDateLike = (raw: string | undefined, fallback: MonthKey): MonthKey => {
    if (!raw) return fallback;
    if (/^\d{4}-\d{2}$/.test(raw)) return raw;
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 7);
    return fallback;
  };

  switch (preset) {
    case "current_month":
      return withRangeLabel(endMonth, endMonth, [endMonth]);
    case "previous_month": {
      const prev = addMonths(endMonth, -1);
      return withRangeLabel(prev, prev, [prev]);
    }
    case "current_year": {
      const start = `${now.getFullYear()}-01`;
      return withRangeLabel(start, endMonth, listMonthKeysInclusive(start, endMonth));
    }
    case "previous_year": {
      const y = now.getFullYear() - 1;
      const start = `${y}-01`;
      const end = `${y}-12`;
      return withRangeLabel(start, end, listMonthKeysInclusive(start, end));
    }
    case "monthly": {
      // Single selected calendar month + year (never the whole year).
      const month = options?.selectedMonth ?? now.getMonth() + 1;
      const mk = clampSelectedMonth(year, month, endMonth);
      return withRangeLabel(mk, mk, [mk]);
    }
    case "yearly": {
      // Selected calendar year only (not a multi-year span).
      const start = `${year}-01`;
      const end = year === now.getFullYear() ? endMonth : `${year}-12`;
      const cappedEnd = compareMonthKeys(end, endMonth) > 0 ? endMonth : end;
      if (compareMonthKeys(start, cappedEnd) > 0) {
        return withRangeLabel(cappedEnd, cappedEnd, [cappedEnd]);
      }
      return withRangeLabel(start, cappedEnd, listMonthKeysInclusive(start, cappedEnd));
    }
    case "1y": {
      const start = addMonths(endMonth, -11);
      return withRangeLabel(start, endMonth, listMonthKeysInclusive(start, endMonth));
    }
    case "2y": {
      const start = addMonths(endMonth, -23);
      return withRangeLabel(start, endMonth, listMonthKeysInclusive(start, endMonth));
    }
    case "3y": {
      const start = addMonths(endMonth, -35);
      return withRangeLabel(start, endMonth, listMonthKeysInclusive(start, endMonth));
    }
    case "4y": {
      const start = addMonths(endMonth, -47);
      return withRangeLabel(start, endMonth, listMonthKeysInclusive(start, endMonth));
    }
    case "5y": {
      const start = addMonths(endMonth, -59);
      return withRangeLabel(start, endMonth, listMonthKeysInclusive(start, endMonth));
    }
    case "custom": {
      const start = monthFromDateLike(options?.customFrom, addMonths(endMonth, -11));
      let end = monthFromDateLike(options?.customTo, endMonth);
      if (compareMonthKeys(end, endMonth) > 0) end = endMonth;
      if (compareMonthKeys(start, end) > 0) {
        return withRangeLabel(end, end, [end]);
      }
      return withRangeLabel(start, end, listMonthKeysInclusive(start, end));
    }
    default: {
      const start = addMonths(endMonth, -11);
      return withRangeLabel(start, endMonth, listMonthKeysInclusive(start, endMonth));
    }
  }
}

/** Chart grouping for a preset — does not change the reporting monthKeys. */
export function chartGranularityForPreset(preset: HistoricalPeriodPreset): HistoricalChartGranularity {
  // Multi-year windows roll up to yearly bars for readability; single-year/month stay monthly.
  if (preset === "2y" || preset === "3y" || preset === "4y" || preset === "5y") return "year";
  return "month";
}

/**
 * Received month for an income entry — always from `entry.date` (never createdAt/updatedAt).
 * Alias kept for existing tests/callers.
 */
export function incomeEntryStartMonth(entry: IncomeEntry): MonthKey {
  const received = incomeEntryReceivedMonth(entry);
  if (received) return received;
  return currentMonthKey();
}

/**
 * Historical monthly income — same actual-income engine as Cashflow.
 * Counts dated entries only in their received month; never projects recurring templates.
 * Legacy buckets apply only when there are no dated entries, and only for the as-of month.
 */
export function historicalIncomeForMonth(
  state: CashflowDashboardState,
  monthKey: MonthKey,
  now = new Date(),
): number {
  return sumActualIncomeForMonth(state, monthKey, now);
}

export function historicalIncomeBySourceForMonth(
  state: CashflowDashboardState,
  monthKey: MonthKey,
  now = new Date(),
): IncomeSourceBreakdownItem[] {
  const bySource = new Map<CashflowIncomeTypeId | "legacy", number>();
  const entries = state.incomeEntries ?? [];
  for (const entry of entries) {
    const amount = entryMonthlyAmount(entry, monthKey, now);
    if (amount <= 0) continue;
    // Canonical type only — never derive from name/icon/amount.
    const source = normalizeIncomeType(entry.incomeType);
    bySource.set(source, (bySource.get(source) ?? 0) + amount);
  }
  if (entries.length === 0 && monthKey === toMonthKey(now)) {
    const legacy = sumActualIncomeForMonth(state, monthKey, now);
    if (legacy > 0) bySource.set("legacy", legacy);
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

function isActiveExpenseRow(row: ExpenseTransactionRow): boolean {
  return row.deleted_at == null && row.transaction_type === "expense";
}

function isActiveIncomeRow(row: ExpenseTransactionRow): boolean {
  return row.deleted_at == null && row.transaction_type === "income";
}

export function expenseAmountForMonth(rows: ExpenseTransactionRow[], monthKey: MonthKey): number {
  return rows.reduce((acc, row) => {
    if (!isActiveExpenseRow(row)) return acc;
    if (!row.transaction_date.startsWith(monthKey)) return acc;
    const amount = Number(row.amount);
    return acc + (Number.isFinite(amount) ? Math.max(0, amount) : 0);
  }, 0);
}

/** Optional ledger income rows (if any) — additive to cashflow income for that month. */
export function ledgerIncomeForMonth(rows: ExpenseTransactionRow[], monthKey: MonthKey): number {
  return rows.reduce((acc, row) => {
    if (!isActiveIncomeRow(row)) return acc;
    if (!row.transaction_date.startsWith(monthKey)) return acc;
    const amount = Number(row.amount);
    return acc + (Number.isFinite(amount) ? Math.max(0, amount) : 0);
  }, 0);
}

export function expenseCategoryBreakdownForMonths(
  rows: ExpenseTransactionRow[],
  monthKeys: MonthKey[],
): CategoryBreakdownItem[] {
  const keySet = new Set(monthKeys);
  const totals = new Map<FinanceCategoryId, number>();
  for (const id of FINANCE_CATEGORY_IDS) totals.set(id, 0);

  for (const row of rows) {
    if (!isActiveExpenseRow(row)) continue;
    const mk = row.transaction_date.slice(0, 7);
    if (!keySet.has(mk)) continue;
    const cat = normalizeFinanceCategory(row.category ?? "Other");
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    totals.set(cat, (totals.get(cat) ?? 0) + amount);
  }

  return FINANCE_CATEGORY_IDS.map((category) => ({
    category,
    label: getFinanceCategoryLabel(category),
    amount: totals.get(category) ?? 0,
  })).filter((item) => item.amount > 0);
}

export function monthHasRecordedData(
  state: CashflowDashboardState,
  rows: ExpenseTransactionRow[],
  monthKey: MonthKey,
  now = new Date(),
): boolean {
  if (historicalIncomeForMonth(state, monthKey, now) > 0) return true;
  if (ledgerIncomeForMonth(rows, monthKey) > 0) return true;
  if (expenseAmountForMonth(rows, monthKey) > 0) return true;
  // Explicit zero-amount records still count as "has data" if any transaction exists that month
  return rows.some(
    (row) =>
      row.deleted_at == null &&
      (row.transaction_type === "expense" || row.transaction_type === "income") &&
      row.transaction_date.startsWith(monthKey),
  );
}

export function buildMonthlySeries(
  state: CashflowDashboardState,
  rows: ExpenseTransactionRow[],
  monthKeys: MonthKey[],
  now = new Date(),
): HistoricalMonthPoint[] {
  return monthKeys.map((key) => {
    const income = historicalIncomeForMonth(state, key, now) + ledgerIncomeForMonth(rows, key);
    const expense = expenseAmountForMonth(rows, key);
    const netCashflow = income - expense;
    const hasData = monthHasRecordedData(state, rows, key, now);
    return {
      key,
      label: formatMonthLabel(key),
      shortLabel: formatMonthShortLabel(key),
      income,
      expense,
      netCashflow,
      savings: netCashflow,
      hasData,
    };
  });
}

export function buildYearlySeries(months: HistoricalMonthPoint[]): HistoricalYearPoint[] {
  const byYear = new Map<YearKey, HistoricalYearPoint>();
  for (const m of months) {
    const year = m.key.slice(0, 4);
    const existing = byYear.get(year) ?? {
      key: year,
      label: year,
      income: 0,
      expense: 0,
      netCashflow: 0,
      savings: 0,
      hasData: false,
      monthsWithData: 0,
    };
    existing.income += m.income;
    existing.expense += m.expense;
    existing.netCashflow += m.netCashflow;
    existing.savings += m.savings;
    if (m.hasData) {
      existing.hasData = true;
      existing.monthsWithData += 1;
    }
    byYear.set(year, existing);
  }
  return Array.from(byYear.values()).sort((a, b) => a.key.localeCompare(b.key));
}

export function buildHistoricalSummary(months: HistoricalMonthPoint[]): HistoricalSummary {
  const totalIncome = months.reduce((a, m) => a + m.income, 0);
  const totalExpenses = months.reduce((a, m) => a + m.expense, 0);
  const netCashflow = totalIncome - totalExpenses;
  const monthsWithData = months.filter((m) => m.hasData).length;
  const divisor = monthsWithData > 0 ? monthsWithData : 0;
  const averageMonthlyIncome = divisor > 0 ? totalIncome / divisor : 0;
  const averageMonthlyExpenses = divisor > 0 ? totalExpenses / divisor : 0;

  let highestIncomeMonth: HistoricalMonthPoint | null = null;
  let highestExpenseMonth: HistoricalMonthPoint | null = null;
  for (const m of months) {
    if (!m.hasData) continue;
    if (!highestIncomeMonth || m.income > highestIncomeMonth.income) highestIncomeMonth = m;
    if (!highestExpenseMonth || m.expense > highestExpenseMonth.expense) highestExpenseMonth = m;
  }

  return {
    totalIncome,
    totalExpenses,
    netCashflow,
    savings: netCashflow,
    savingsRate: totalIncome > 0 ? (netCashflow / totalIncome) * 100 : null,
    averageMonthlyIncome,
    averageMonthlyExpenses,
    highestIncomeMonth,
    highestExpenseMonth,
    monthsInRange: months.length,
    monthsWithData,
    hasAnyData: monthsWithData > 0,
  };
}

export function buildPeriodDetail(
  state: CashflowDashboardState,
  rows: ExpenseTransactionRow[],
  monthKeys: MonthKey[],
  label: string,
  key: string,
  now = new Date(),
): PeriodDetail {
  const keySet = new Set(monthKeys);
  let totalIncome = 0;
  let totalExpenses = 0;
  const incomeSourceMap = new Map<CashflowIncomeTypeId | "legacy", number>();

  for (const mk of monthKeys) {
    totalIncome += historicalIncomeForMonth(state, mk, now) + ledgerIncomeForMonth(rows, mk);
    totalExpenses += expenseAmountForMonth(rows, mk);
    for (const item of historicalIncomeBySourceForMonth(state, mk, now)) {
      incomeSourceMap.set(item.source, (incomeSourceMap.get(item.source) ?? 0) + item.amount);
    }
  }

  const periodRows = rows.filter(
    (row) =>
      row.deleted_at == null &&
      (row.transaction_type === "expense" || row.transaction_type === "income") &&
      keySet.has(row.transaction_date.slice(0, 7)),
  );

  let largestExpense: PeriodDetail["largestExpense"] = null;
  let largestIncome: PeriodDetail["largestIncome"] = null;

  for (const row of periodRows) {
    const amount = Number(row.amount);
    if (!Number.isFinite(amount)) continue;
    if (row.transaction_type === "expense") {
      if (!largestExpense || amount > largestExpense.amount) {
        largestExpense = { description: row.description, amount, date: row.transaction_date };
      }
    }
    if (row.transaction_type === "income") {
      if (!largestIncome || amount > largestIncome.amount) {
        largestIncome = { description: row.description, amount, date: row.transaction_date };
      }
    }
  }

  // Largest income from cashflow entries if ledger has none
  if (!largestIncome) {
    for (const entry of state.incomeEntries ?? []) {
      for (const mk of monthKeys) {
        const amount = entryMonthlyAmount(entry, mk, now);
        if (amount <= 0) continue;
        if (!largestIncome || amount > largestIncome.amount) {
          largestIncome = { description: entry.name, amount, date: entry.date };
        }
      }
    }
  }

  const incomeSources = Array.from(incomeSourceMap.entries())
    .map(([source, amount]) => ({
      source,
      label:
        source === "legacy"
          ? "Legacy income"
          : (CASHFLOW_INCOME_TYPES.find((t) => t.id === source)?.label ?? source),
      amount,
    }))
    .filter((i) => i.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  return {
    key,
    label,
    totalIncome,
    totalExpenses,
    netCashflow: totalIncome - totalExpenses,
    expenseCategories: expenseCategoryBreakdownForMonths(rows, monthKeys),
    incomeSources,
    transactionCount: periodRows.length + (state.incomeEntries ?? []).filter((entry) =>
      monthKeys.some((mk) => entryAppliesToMonth(entry, mk, now) && entryMonthlyAmount(entry, mk, now) > 0),
    ).length,
    largestExpense,
    largestIncome,
  };
}

export function yearOverYearComparison(years: HistoricalYearPoint[]): HistoricalYearPoint[] {
  return years.filter((y) => y.hasData);
}
