/**
 * Finance History Dashboard — period filter KPIs must follow the selected reporting range.
 * Preserves actual-income engine from PR #122 (received-date attribution).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { defaultCashflowState } from "../src/components/cashflow/cashflow-storage.ts";
import {
  buildHistoricalSummary,
  buildMonthlySeries,
  chartGranularityForPreset,
  resolveHistoricalRange,
} from "../src/lib/finance/historical-analytics.ts";

const AS_OF = new Date(2026, 11, 6); // 6 Dec 2026

/** Recorded income fixture from the period-filter brief (includes Aug bonus in month total). */
const INCOME_BY_MONTH = {
  "2026-02": 291_000,
  "2026-03": 357_000,
  "2026-04": 368_000,
  "2026-05": 388_000,
  "2026-06": 400_000,
  "2026-07": 376_000,
  "2026-08": 428_000,
  "2026-09": 373_000,
  "2026-10": 454_000,
  "2026-11": 422_000,
  "2026-12": 435_190,
};

function makeState() {
  const state = defaultCashflowState();
  for (const key of Object.keys(state.income)) state.income[key] = 0;
  state.incomeEntries = Object.entries(INCOME_BY_MONTH).map(([month, amount]) => ({
    id: `inc-${month}`,
    name: `${month} Income`,
    amount,
    incomeType: month === "2026-08" ? "bonus" : "salary",
    // Frequency metadata must not project into other months
    frequency: "monthly",
    date: `${month}-01`,
    createdAt: "2026-12-01T00:00:00.000Z",
  }));
  // Force August to include salary+bonus semantics as a single received-month total per fixture
  state.incomeEntries = state.incomeEntries.map((e) =>
    e.id === "inc-2026-08" ? { ...e, incomeType: "salary", name: "August Income (incl. bonus)" } : e,
  );
  return state;
}

function summaryFor(preset, options = {}) {
  const range = resolveHistoricalRange(preset, { now: AS_OF, ...options });
  const series = buildMonthlySeries(makeState(), [], range.monthKeys, AS_OF);
  return { range, series, summary: buildHistoricalSummary(series) };
}

test("fixture annual income is NPR 4,292,190", () => {
  const total = Object.values(INCOME_BY_MONTH).reduce((a, b) => a + b, 0);
  assert.equal(total, 4_292_190);
});

test("Monthly → December / November / July / February update KPI totals", () => {
  const cases = [
    [12, 435_190],
    [11, 422_000],
    [7, 376_000],
    [2, 291_000],
  ];
  for (const [month, expected] of cases) {
    const { range, summary } = summaryFor("monthly", { selectedYear: 2026, selectedMonth: month });
    assert.equal(range.monthKeys.length, 1);
    assert.equal(summary.totalIncome, expected, `month ${month}`);
    assert.equal(summary.monthsInRange, 1);
  }
});

test("Current Month / Previous Month / Current Year / Yearly 2026", () => {
  assert.equal(summaryFor("current_month").summary.totalIncome, 435_190);
  assert.equal(summaryFor("previous_month").summary.totalIncome, 422_000);
  assert.equal(summaryFor("current_year").summary.totalIncome, 4_292_190);
  assert.equal(summaryFor("yearly", { selectedYear: 2026 }).summary.totalIncome, 4_292_190);
});

test("Monthly and Yearly presets no longer share identical annual KPI ranges", () => {
  const monthlyDec = summaryFor("monthly", { selectedYear: 2026, selectedMonth: 12 });
  const yearly = summaryFor("yearly", { selectedYear: 2026 });
  assert.equal(monthlyDec.summary.totalIncome, 435_190);
  assert.equal(yearly.summary.totalIncome, 4_292_190);
  assert.notEqual(monthlyDec.summary.totalIncome, yearly.summary.totalIncome);
  assert.notDeepEqual(monthlyDec.range.monthKeys, yearly.range.monthKeys);
});

test("empty selected month stays at zero — never falls back to annual totals", () => {
  const { range, summary } = summaryFor("monthly", { selectedYear: 2025, selectedMonth: 6 });
  assert.deepEqual(range.monthKeys, ["2025-06"]);
  assert.equal(summary.totalIncome, 0);
  assert.equal(summary.totalExpenses, 0);
  assert.equal(summary.hasAnyData, false);
  assert.notEqual(summary.totalIncome, 4_292_190);
});

test("1Y / 2Y / 3Y / 4Y / 5Y lengths and multi-year inclusion", () => {
  assert.equal(resolveHistoricalRange("1y", { now: AS_OF }).monthKeys.length, 12);
  assert.equal(resolveHistoricalRange("2y", { now: AS_OF }).monthKeys.length, 24);
  assert.equal(resolveHistoricalRange("3y", { now: AS_OF }).monthKeys.length, 36);
  assert.equal(resolveHistoricalRange("4y", { now: AS_OF }).monthKeys.length, 48);
  assert.equal(resolveHistoricalRange("5y", { now: AS_OF }).monthKeys.length, 60);

  // Synthetic prior-year income must appear only inside wide windows
  const state = makeState();
  state.incomeEntries.push({
    id: "old-2024",
    name: "2024 Salary",
    amount: 100_000,
    incomeType: "salary",
    frequency: "once",
    date: "2024-06-01",
    createdAt: "2024-06-01T00:00:00.000Z",
  });
  state.incomeEntries.push({
    id: "old-2023",
    name: "2023 Salary",
    amount: 50_000,
    incomeType: "salary",
    frequency: "once",
    date: "2023-03-01",
    createdAt: "2023-03-01T00:00:00.000Z",
  });

  const sumFor = (preset) => {
    const range = resolveHistoricalRange(preset, { now: AS_OF });
    return buildHistoricalSummary(buildMonthlySeries(state, [], range.monthKeys, AS_OF)).totalIncome;
  };

  const base2026 = 4_292_190;
  // 1Y = 2025-12..2026-12; 2Y = 2025-01..2026-12 — both exclude 2024/2023
  assert.equal(sumFor("1y"), base2026);
  assert.equal(sumFor("2y"), base2026);
  // 3Y = 2024-01..2026-12 includes June 2024 only
  assert.equal(sumFor("3y"), base2026 + 100_000);
  // 4Y/5Y include March 2023 as well
  assert.equal(sumFor("4y"), base2026 + 100_000 + 50_000);
  assert.equal(sumFor("5y"), base2026 + 100_000 + 50_000);
});

test("chart granularity is independent of reporting range", () => {
  assert.equal(chartGranularityForPreset("monthly"), "month");
  assert.equal(chartGranularityForPreset("yearly"), "month");
  assert.equal(chartGranularityForPreset("1y"), "month");
  assert.equal(chartGranularityForPreset("2y"), "year");
  assert.equal(chartGranularityForPreset("3y"), "year");
  assert.equal(chartGranularityForPreset("5y"), "year");
});

test("active range labels are present for KPI filter bar", () => {
  const monthly = resolveHistoricalRange("monthly", { now: AS_OF, selectedYear: 2026, selectedMonth: 7 });
  const yearly = resolveHistoricalRange("yearly", { now: AS_OF, selectedYear: 2026 });
  assert.equal(monthly.label, "July 2026");
  assert.match(yearly.label, /January 2026/);
  assert.match(yearly.label, /December 2026/);
});
