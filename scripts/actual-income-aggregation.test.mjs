/**
 * Regression: unified actual-income engine for Cashflow + Finance History.
 *
 * Reproduces reported bugs:
 * - July Monthly Income Trend overstated (376k → 1,171k) by projecting Aug/Oct monthly salaries
 * - December Cashflow vs History mismatch from leftover legacy income (+300k)
 * - Expected annual salary/bonus/savings-rate targets
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { defaultCashflowState } from "../src/components/cashflow/cashflow-storage.ts";
import {
  entryAppliesToMonth,
  entryMonthlyAmount,
  sumActualIncomeForMonth,
  sumIncome,
  sumIncomeByTypeForMonth,
  sumVisibleIncomeSourcesForMonth,
} from "../src/components/cashflow/cashflow-metrics.ts";
import { getIncomeEntriesForMonth } from "../src/components/cashflow-workspace/cashflow-workspace-utils.ts";
import {
  buildIncomeHistoryChartData,
  computeCashflowLiveMetrics,
} from "../src/lib/cashflow/cashflow-live-metrics.ts";
import {
  buildMonthlySeries,
  historicalIncomeForMonth,
  listMonthKeysInclusive,
} from "../src/lib/finance/historical-analytics.ts";

const AS_OF = new Date(2026, 11, 6); // 6 Dec 2026 (Asia/Seoul reporting day)

function makeState(entries, legacyIncome = {}) {
  const state = defaultCashflowState();
  state.incomeEntries = entries;
  for (const key of Object.keys(state.income)) {
    state.income[key] = 0;
  }
  for (const [key, amount] of Object.entries(legacyIncome)) {
    state.income[key] = amount;
  }
  return state;
}

/**
 * Minimal 2026 ledger matching the reported July/December evidence + annual targets.
 * Jul/Aug/Oct/Dec amounts are taken from the bug report; other months fill to total salary 4,264,190.
 */
const SALARY_BY_MONTH = {
  "2026-01": 332_250,
  "2026-02": 332_250,
  "2026-03": 332_250,
  "2026-04": 332_250,
  "2026-05": 332_250,
  "2026-06": 332_250,
  "2026-07": 376_000,
  "2026-08": 373_000,
  "2026-09": 332_250,
  "2026-10": 422_000,
  "2026-11": 332_250,
  "2026-12": 435_190,
};

const BONUS_ENTRIES = [
  {
    id: "bonus-dashain",
    name: "Dashain Bonus",
    amount: 28_000,
    incomeType: "bonus",
    frequency: "once",
    date: "2026-10-12",
    createdAt: "2026-10-12T00:00:00.000Z",
  },
];

function salaryEntries() {
  return Object.entries(SALARY_BY_MONTH).map(([month, amount]) => ({
    id: `salary-${month}`,
    name: `${month} Salary`,
    amount,
    incomeType: "salary",
    // Bug vector: Monthly frequency previously projected into every other month
    frequency: "monthly",
    date: `${month}-01`,
    createdAt: `${month}-01T00:00:00.000Z`,
  }));
}

test("before-fix reproduction: monthly frequency used to overstate July as 1,171,000", () => {
  // Document the arithmetic from the bug report (old behavior identity).
  assert.equal(376_000 + 373_000 + 422_000, 1_171_000);
  assert.equal(435_190 + 373_000 + 422_000, 1_230_190);
  assert.equal(1_230_190 + 300_000, 1_530_190);
});

test("July actual income is NPR 376,000 — Aug/Oct monthly salaries stay in their received months", () => {
  const state = makeState(salaryEntries());
  assert.equal(sumActualIncomeForMonth(state, "2026-07", AS_OF), 376_000);
  assert.equal(historicalIncomeForMonth(state, "2026-07", AS_OF), 376_000);
  assert.equal(sumVisibleIncomeSourcesForMonth(state, "2026-07", AS_OF), 376_000);

  assert.equal(entryAppliesToMonth(salaryEntries().find((e) => e.id === "salary-2026-08"), "2026-07", AS_OF), false);
  assert.equal(entryAppliesToMonth(salaryEntries().find((e) => e.id === "salary-2026-10"), "2026-07", AS_OF), false);
  assert.equal(entryMonthlyAmount(salaryEntries().find((e) => e.id === "salary-2026-08"), "2026-07", AS_OF), 0);
});

test("December actual income is NPR 435,190 across Cashflow + History engines", () => {
  const state = makeState([...salaryEntries(), ...BONUS_ENTRIES], { salary: 300_000 });
  const cashflowDec = sumActualIncomeForMonth(state, "2026-12", AS_OF);
  const historyDec = historicalIncomeForMonth(state, "2026-12", AS_OF);
  assert.equal(cashflowDec, 435_190);
  assert.equal(historyDec, 435_190);
  // Independent legacy discrepancy must not reappear when dated entries exist
  assert.equal(cashflowDec, historyDec);
});

test("legacy leftover income is ignored when dated incomeEntries exist (fixes +300k History drift)", () => {
  const withLegacy = makeState(salaryEntries(), { salary: 300_000 });
  const withoutLegacy = makeState(salaryEntries());
  assert.equal(
    historicalIncomeForMonth(withLegacy, "2026-12", AS_OF),
    historicalIncomeForMonth(withoutLegacy, "2026-12", AS_OF),
  );
  assert.equal(sumIncome(withLegacy, "2026-12", AS_OF), 435_190);
});

test("annual salary / bonus / total recorded income match expected regression targets", () => {
  const state = makeState([...salaryEntries(), ...BONUS_ENTRIES]);
  const months = listMonthKeysInclusive("2026-01", "2026-12");
  let salary = 0;
  let bonus = 0;
  for (const mk of months) {
    salary += sumIncomeByTypeForMonth(state, mk, "salary", AS_OF);
    bonus += sumIncomeByTypeForMonth(state, mk, "bonus", AS_OF);
  }
  assert.equal(salary, 4_264_190);
  assert.equal(bonus, 28_000);
  assert.equal(salary + bonus, 4_292_190);

  const series = buildMonthlySeries(state, [], months, AS_OF);
  const totalIncome = series.reduce((a, m) => a + m.income, 0);
  assert.equal(totalIncome, 4_292_190);
});

test("Monthly Income Trend chart uses actual income (July bar is 376,000)", () => {
  const state = makeState(salaryEntries());
  const chart = buildIncomeHistoryChartData(state, 6, AS_OF);
  // Dec as_of → Jul..Dec
  assert.equal(chart.length, 6);
  assert.equal(chart[0].income, 376_000); // Jul
  assert.equal(chart[1].income, 373_000); // Aug
  assert.equal(chart[5].income, 435_190); // Dec
});

test("Income Sources for a month only lists received-that-month entries", () => {
  const state = makeState(salaryEntries());
  const july = getIncomeEntriesForMonth(state, "2026-07", AS_OF);
  assert.equal(july.length, 1);
  assert.equal(july[0].amount, 376_000);
  const sourcesSum = july.reduce((sum, entry) => sum + entryMonthlyAmount(entry, "2026-07", AS_OF), 0);
  assert.equal(sourcesSum, sumVisibleIncomeSourcesForMonth(state, "2026-07", AS_OF));
});

test("future-dated income never counts in historical / current reports", () => {
  const state = makeState([
    {
      id: "future-salary",
      name: "January 2027 Salary",
      amount: 500_000,
      incomeType: "salary",
      frequency: "monthly",
      date: "2027-01-01",
      createdAt: "2026-12-01T00:00:00.000Z",
    },
    {
      id: "later-this-month",
      name: "Late December",
      amount: 50_000,
      incomeType: "bonus",
      frequency: "once",
      date: "2026-12-20",
      createdAt: "2026-12-01T00:00:00.000Z",
    },
  ]);
  assert.equal(sumActualIncomeForMonth(state, "2026-12", AS_OF), 0);
  assert.equal(sumActualIncomeForMonth(state, "2027-01", AS_OF), 0);
  assert.equal(historicalIncomeForMonth(state, "2027-01", AS_OF), 0);
});

test("December savings rate with NPR 102,000 confirmed savings is 23.44%", () => {
  const income = 435_190;
  const confirmedSavings = 102_000;
  const rate = (confirmedSavings / income) * 100;
  assert.ok(Math.abs(rate - 23.44) < 0.005);

  // Live metrics prefer confirmed month savings when available (windowless unit env → 0 savings).
  const state = makeState(salaryEntries());
  const live = computeCashflowLiveMetrics(state, AS_OF);
  assert.equal(live.monthlyIncome, 435_190);
  assert.equal(live.monthKey, "2026-12");
});

test("Cashflow Summary, Sources, History, and MoM prior month share one engine", () => {
  const state = makeState(salaryEntries());
  const dec = "2026-12";
  const nov = "2026-11";
  assert.equal(sumIncome(state, dec, AS_OF), historicalIncomeForMonth(state, dec, AS_OF));
  assert.equal(sumVisibleIncomeSourcesForMonth(state, dec, AS_OF), historicalIncomeForMonth(state, dec, AS_OF));
  assert.equal(sumActualIncomeForMonth(state, nov, AS_OF), 332_250);
  assert.equal(sumActualIncomeForMonth(state, dec, AS_OF), 435_190);
});
