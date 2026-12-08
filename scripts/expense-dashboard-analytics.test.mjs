/**
 * Expense Command Center — period aggregation regression fixtures.
 * Historical paid transactions are test fixtures, not production hardcodes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  aggregateExpenseDashboard,
  buildExpenseReportingPeriod,
  buildMonthlyBreakdownForYear,
  shiftExpenseMonthKey,
  toPaidExpenseRow,
} from "../src/lib/expense-workspace/expense-dashboard-analytics.ts";

const AS_OF = new Date(2026, 11, 8); // 8 Dec 2026 (Asia/Seoul task context)
const MONTHLY_BUDGET = 141_927;

function expense(partial) {
  return {
    id: partial.id,
    title: partial.title,
    amount: partial.amount,
    payerId: "me",
    category: partial.category ?? "Other",
    splitEqually: true,
    date: partial.date,
    amountCurrency: partial.amountCurrency ?? "NPR",
  };
}

/** August + September 2026 paid fixtures from the product brief. */
function fixtureExpenses() {
  return [
    expense({
      id: 1,
      title: "Cursor Payments",
      amount: 10_000,
      category: "Other",
      date: "2026-08-05",
    }),
    expense({
      id: 2,
      title: "Python Django Diploma",
      amount: 28_000,
      category: "Education",
      date: "2026-08-12",
    }),
    expense({
      id: 3,
      title: "SIP on Stocks Payments",
      amount: 50_000,
      category: "Investment",
      date: "2026-09-01",
    }),
    expense({
      id: 4,
      title: "WiFi Home Kathmandu",
      amount: 12_000,
      category: "Utilities",
      date: "2026-09-08",
    }),
    expense({
      id: 5,
      title: "Gas / Home Expenses",
      amount: 10_000,
      category: "Utilities",
      date: "2026-09-15",
    }),
  ];
}

function paidMeta(paidAt = "2026-12-01") {
  return Object.fromEntries(fixtureExpenses().map((row) => [row.id, { paidAt, dueDate: row.date }]));
}

function aggregate(mode, options = {}) {
  const period = buildExpenseReportingPeriod({
    mode,
    monthKey: options.monthKey,
    year: options.year,
    now: AS_OF,
  });
  return aggregateExpenseDashboard({
    expenses: options.expenses ?? fixtureExpenses(),
    metaMap: options.metaMap ?? paidMeta(),
    period,
    monthlyBudgetNpr: options.monthlyBudgetNpr ?? MONTHLY_BUDGET,
    historicalMonthlyBudgets: options.historicalMonthlyBudgets,
    now: AS_OF,
    hasLoaded: true,
  });
}

test("August 2026 paid fixtures total NPR 38,000 across 2 transactions", () => {
  const result = aggregate("monthly", { monthKey: "2026-08" });
  assert.equal(result.totalPaidCashOutflowsNpr, 38_000);
  assert.equal(result.paidTransactionCount, 2);
  assert.equal(result.period.label, "August 2026");
});

test("September 2026 paid fixtures total NPR 72,000 across 3 transactions", () => {
  const result = aggregate("monthly", { monthKey: "2026-09" });
  assert.equal(result.totalPaidCashOutflowsNpr, 72_000);
  assert.equal(result.paidTransactionCount, 3);
  assert.equal(result.investmentTransferNpr, 50_000);
  assert.equal(result.budgetApplicablePaidNpr, 22_000);
});

test("2026 yearly total reconciles to NPR 110,000 across 5 fixtures", () => {
  const result = aggregate("yearly", { year: 2026 });
  assert.equal(result.totalPaidCashOutflowsNpr, 110_000);
  assert.equal(result.paidTransactionCount, 5);
});

test("All Time totals reconcile with historical paid records", () => {
  const result = aggregate("all_time");
  assert.equal(result.totalPaidCashOutflowsNpr, 110_000);
  assert.equal(result.paidTransactionCount, 5);
});

test("switching months updates calculations independently", () => {
  const aug = aggregate("monthly", { monthKey: "2026-08" });
  const sep = aggregate("monthly", { monthKey: "2026-09" });
  const dec = aggregate("monthly", { monthKey: "2026-12" });
  assert.equal(aug.totalPaidCashOutflowsNpr, 38_000);
  assert.equal(sep.totalPaidCashOutflowsNpr, 72_000);
  assert.equal(dec.totalPaidCashOutflowsNpr, 0);
  assert.equal(dec.paidTransactionCount, 0);
});

test("yearly totals equal the sum of monthly breakdown rows", () => {
  const yearly = aggregate("yearly", { year: 2026 });
  const sumMonths = yearly.monthlyBreakdown.reduce((sum, row) => sum + row.totalPaidNpr, 0);
  const sumCounts = yearly.monthlyBreakdown.reduce((sum, row) => sum + row.paidTransactionCount, 0);
  assert.equal(sumMonths, yearly.totalPaidCashOutflowsNpr);
  assert.equal(sumCounts, yearly.paidTransactionCount);
  assert.equal(yearly.monthlyBreakdown[7].totalPaidNpr, 38_000); // August
  assert.equal(yearly.monthlyBreakdown[8].totalPaidNpr, 72_000); // September
  assert.equal(yearly.monthlyBreakdown[11].totalPaidNpr, 0); // December empty
  assert.equal(yearly.monthlyBreakdown[11].paidTransactionCount, 0);
});

test("December shows zero only when no eligible December payments exist", () => {
  const empty = aggregate("monthly", { monthKey: "2026-12" });
  assert.equal(empty.totalPaidCashOutflowsNpr, 0);
  assert.equal(empty.paidTransactionCount, 0);

  const withDec = aggregate("monthly", {
    monthKey: "2026-12",
    expenses: [
      ...fixtureExpenses(),
      expense({ id: 99, title: "December Rent", amount: 25_000, category: "Rent", date: "2026-12-01" }),
    ],
    metaMap: {
      ...paidMeta(),
      99: { paidAt: "2026-12-02", dueDate: "2026-12-01" },
    },
  });
  assert.equal(withDec.totalPaidCashOutflowsNpr, 25_000);
  assert.equal(withDec.paidTransactionCount, 1);
});

test("pending and overdue transactions are excluded from paid totals", () => {
  const expenses = [
    ...fixtureExpenses(),
    expense({ id: 60, title: "Pending Internet", amount: 3_000, category: "Utilities", date: "2026-09-20" }),
    expense({ id: 61, title: "Overdue Water", amount: 2_000, category: "Utilities", date: "2026-09-01" }),
  ];
  const metaMap = {
    ...paidMeta(),
    60: { dueDate: "2026-12-20" }, // upcoming / pending
    61: { dueDate: "2026-09-01" }, // overdue relative to AS_OF
  };
  const sep = aggregate("monthly", { monthKey: "2026-09", expenses, metaMap });
  assert.equal(sep.totalPaidCashOutflowsNpr, 72_000);
  assert.equal(sep.paidTransactionCount, 3);
  assert.equal(sep.pendingPaymentsCount, 1);
  assert.equal(sep.pendingPaymentsNpr, 3_000);
  assert.equal(sep.overduePaymentsCount, 1);
  assert.equal(sep.overduePaymentsNpr, 2_000);
});

test("marking a historical expense as paid keeps reporting month on expense.date", () => {
  const expenses = [
    expense({ id: 7, title: "August Bill Paid In December", amount: 5_000, category: "Utilities", date: "2026-08-20" }),
  ];
  const metaMap = {
    7: { paidAt: "2026-12-08", dueDate: "2026-08-20" },
  };
  const aug = aggregate("monthly", { monthKey: "2026-08", expenses, metaMap });
  const dec = aggregate("monthly", { monthKey: "2026-12", expenses, metaMap });
  assert.equal(aug.totalPaidCashOutflowsNpr, 5_000);
  assert.equal(aug.paidTransactionCount, 1);
  assert.equal(dec.totalPaidCashOutflowsNpr, 0);
  assert.equal(dec.paidTransactionCount, 0);
});

test("cancelled expenses never count as paid", () => {
  const expenses = [expense({ id: 8, title: "Cancelled", amount: 9_000, category: "Food", date: "2026-08-01" })];
  const metaMap = { 8: { paidAt: "2026-08-02", cancelled: true, dueDate: "2026-08-01" } };
  const result = aggregate("monthly", { monthKey: "2026-08", expenses, metaMap });
  assert.equal(result.totalPaidCashOutflowsNpr, 0);
  assert.equal(result.paidTransactionCount, 0);
});

test("multi-currency rows use NPR base amount without dropping non-NPR entries", () => {
  const expenses = [
    expense({
      id: 10,
      title: "KRW grocery (stored NPR base)",
      amount: 4_500,
      category: "Food",
      date: "2026-08-03",
      amountCurrency: "KRW",
    }),
  ];
  const metaMap = { 10: { paidAt: "2026-08-03", dueDate: "2026-08-03" } };
  const result = aggregate("monthly", { monthKey: "2026-08", expenses, metaMap });
  assert.equal(result.totalPaidCashOutflowsNpr, 4_500);
  assert.equal(result.paidTransactionCount, 1);
});

test("duplicate expense ids are not double-counted", () => {
  const row = expense({ id: 1, title: "Cursor Payments", amount: 10_000, category: "Other", date: "2026-08-05" });
  const expenses = [row, { ...row }];
  const metaMap = { 1: { paidAt: "2026-08-05", dueDate: "2026-08-05" } };
  const result = aggregate("monthly", { monthKey: "2026-08", expenses, metaMap });
  assert.equal(result.totalPaidCashOutflowsNpr, 10_000);
  assert.equal(result.paidTransactionCount, 1);
});

test("monthly remaining budget uses Budget Planner total minus budget-applicable paid spend", () => {
  const sep = aggregate("monthly", { monthKey: "2026-09" });
  // September budget-applicable = 12k + 10k = 22k (SIP investment excluded)
  assert.equal(sep.budgetApplicablePaidNpr, 22_000);
  assert.equal(sep.remainingBudgetNpr, MONTHLY_BUDGET - 22_000);
  assert.equal(sep.budgetUsagePercent, Math.round((22_000 / MONTHLY_BUDGET) * 100));
  assert.equal(sep.investmentTransferNpr, 50_000);
});

test("yearly budget does not compare against a single monthly budget without labeling", () => {
  const estimated = aggregate("yearly", { year: 2026 });
  assert.equal(estimated.yearlyBudgetIsEstimate, true);
  assert.ok(estimated.yearlyBudgetNpr != null);
  assert.notEqual(estimated.yearlyBudgetNpr, MONTHLY_BUDGET);

  const historical = aggregate("yearly", {
    year: 2026,
    historicalMonthlyBudgets: {
      "2026-01": MONTHLY_BUDGET,
      "2026-02": MONTHLY_BUDGET,
    },
  });
  assert.equal(historical.yearlyBudgetNpr, MONTHLY_BUDGET * 2);
  assert.equal(historical.yearlyBudgetIsEstimate, true); // partial history still estimate-flagged
});

test("unpaid expenses do not inflate paid monthly breakdown rows", () => {
  const expenses = fixtureExpenses();
  const metaMap = {
    1: { paidAt: "2026-08-06", dueDate: "2026-08-05" },
    2: { dueDate: "2026-08-12" }, // unpaid
    3: { paidAt: "2026-09-02", dueDate: "2026-09-01" },
    4: { paidAt: "2026-09-09", dueDate: "2026-09-08" },
    5: { paidAt: "2026-09-16", dueDate: "2026-09-15" },
  };
  const rows = buildMonthlyBreakdownForYear(
    expenses.map((item) => toPaidExpenseRow(item, metaMap)).filter(Boolean),
    2026,
  );
  assert.equal(rows[7].totalPaidNpr, 10_000);
  assert.equal(rows[7].paidTransactionCount, 1);
  assert.equal(rows[8].totalPaidNpr, 72_000);
});

test("month key navigation preserves YYYY-MM format across year boundaries", () => {
  assert.equal(shiftExpenseMonthKey("2026-01", -1), "2025-12");
  assert.equal(shiftExpenseMonthKey("2025-12", 1), "2026-01");
});

test("current December with only historical paid data shows zero spent and full remaining budget", () => {
  const dec = aggregate("monthly", { monthKey: "2026-12" });
  assert.equal(dec.totalPaidCashOutflowsNpr, 0);
  assert.equal(dec.paidTransactionCount, 0);
  assert.equal(dec.remainingBudgetNpr, MONTHLY_BUDGET);
  assert.equal(dec.budgetUsagePercent, 0);
});

test("monthly mode still builds full-year breakdown so other months remain navigable", () => {
  const dec = aggregate("monthly", { monthKey: "2026-12" });
  assert.equal(dec.monthlyBreakdown[7].totalPaidNpr, 38_000);
  assert.equal(dec.monthlyBreakdown[8].totalPaidNpr, 72_000);
  assert.equal(dec.monthlyBreakdown[11].totalPaidNpr, 0);
});

test("all-time mode does not mix unbounded history with a single-year budget basis", () => {
  const allTime = aggregate("all_time");
  assert.equal(allTime.totalPaidCashOutflowsNpr, 110_000);
  assert.equal(allTime.budgetUsagePercent, null);
  assert.equal(allTime.remainingBudgetNpr, null);
});
