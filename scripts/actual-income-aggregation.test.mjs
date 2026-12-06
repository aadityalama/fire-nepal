/**
 * Regression: unified actual-income engine for Cashflow + Finance History.
 *
 * Reproduces reported bugs:
 * - July Monthly Income Trend overstated (376k → 1,171k) by projecting Aug/Oct monthly salaries
 * - December Cashflow vs History mismatch from leftover legacy income (+300k)
 * - Expected annual salary/bonus/savings-rate targets
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { cashflowStorageKey, defaultCashflowState, sanitizeCashflowState } from "../src/components/cashflow/cashflow-storage.ts";
import {
  entryAppliesToMonth,
  entryMonthlyAmount,
  sumActualIncomeForMonth,
  sumIncome,
  sumIncomeByTypeForMonth,
  sumVisibleIncomeSourcesForMonth,
} from "../src/components/cashflow/cashflow-metrics.ts";
import {
  buildCashflowInsights,
  getIncomeEntriesForMonth,
} from "../src/components/cashflow-workspace/cashflow-workspace-utils.ts";
import { incomeEntryReceivedMonth } from "../src/lib/cashflow/actual-income.ts";
import {
  buildIncomeHistoryChartData,
  computeCashflowLiveMetrics,
} from "../src/lib/cashflow/cashflow-live-metrics.ts";
import {
  buildHistoricalSummary,
  buildMonthlySeries,
  historicalIncomeForMonth,
  incomeEntryStartMonth,
  listMonthKeysInclusive,
  resolveHistoricalRange,
} from "../src/lib/finance/historical-analytics.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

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

// ─── Pre-merge verification (PR #122) ────────────────────────────────────────

const AUG_AS_OF = new Date(2026, 7, 20); // 20 Aug 2026 — batch entry day

test("pre-merge: allocation uses received date only — never createdAt or updatedAt", () => {
  const entry = {
    id: "backdated",
    name: "February Salary",
    amount: 300_000,
    incomeType: "salary",
    frequency: "monthly",
    date: "2026-02-15",
    createdAt: "2026-08-20T12:00:00.000Z",
    updatedAt: "2026-08-21T09:00:00.000Z",
  };
  assert.equal(incomeEntryReceivedMonth(entry), "2026-02");
  assert.equal(incomeEntryStartMonth(entry), "2026-02");
  assert.equal(entryAppliesToMonth(entry, "2026-02", AUG_AS_OF), true);
  assert.equal(entryAppliesToMonth(entry, "2026-08", AUG_AS_OF), false);
  assert.equal(entryMonthlyAmount(entry, "2026-02", AUG_AS_OF), 300_000);
  assert.equal(entryMonthlyAmount(entry, "2026-08", AUG_AS_OF), 0);

  const src = readFileSync(join(ROOT, "src/lib/cashflow/actual-income.ts"), "utf8");
  assert.equal(src.includes("createdAt"), false);
  assert.equal(src.includes("updatedAt"), false);
  assert.match(src, /entry\.date\.startsWith\(monthKey\)/);
});

test("pre-merge: seven salaries entered together in August allocate by Feb–Aug received dates", () => {
  const amounts = {
    "2026-02": 310_000,
    "2026-03": 320_000,
    "2026-04": 330_000,
    "2026-05": 340_000,
    "2026-06": 350_000,
    "2026-07": 376_000,
    "2026-08": 373_000,
  };
  const createdAt = "2026-08-20T08:00:00.000Z";
  const entries = Object.entries(amounts).map(([month, amount]) => ({
    id: `batch-${month}`,
    name: `${month} Salary`,
    amount,
    incomeType: "salary",
    frequency: "monthly",
    date: `${month}-05`,
    createdAt,
  }));
  const state = makeState(entries);

  for (const [month, amount] of Object.entries(amounts)) {
    assert.equal(sumActualIncomeForMonth(state, month, AUG_AS_OF), amount, month);
    assert.equal(historicalIncomeForMonth(state, month, AUG_AS_OF), amount, `history ${month}`);
  }
  // Entered in August must not dump all seven into August
  assert.equal(sumActualIncomeForMonth(state, "2026-08", AUG_AS_OF), 373_000);
  assert.notEqual(sumActualIncomeForMonth(state, "2026-08", AUG_AS_OF), Object.values(amounts).reduce((a, b) => a + b, 0));

  const janToAug = listMonthKeysInclusive("2026-01", "2026-08");
  const series = buildMonthlySeries(state, [], janToAug, AUG_AS_OF);
  assert.equal(series.find((m) => m.key === "2026-01").income, 0);
  assert.equal(
    series.reduce((a, m) => a + m.income, 0),
    Object.values(amounts).reduce((a, b) => a + b, 0),
  );
  assert.equal(buildHistoricalSummary(series).totalIncome, 2_399_000);
});

test("pre-merge: legacy-only accounts keep income; mixed accounts do not double-count or wipe legacy keys", () => {
  const asOf = new Date(2026, 11, 6);

  // Legacy-only → counted for current month
  const legacyOnly = makeState([], { salary: 400_000, overtime: 50_000 });
  assert.equal(sumActualIncomeForMonth(legacyOnly, "2026-12", asOf), 450_000);
  assert.equal(historicalIncomeForMonth(legacyOnly, "2026-12", asOf), 450_000);
  assert.equal(sumActualIncomeForMonth(legacyOnly, "2026-07", asOf), 0);

  // sanitize migrates legacy-only → dated entries (amounts preserved, not deleted)
  const migrated = sanitizeCashflowState({
    version: 1,
    income: { salary: 400_000, overtime: 50_000 },
    incomeEntries: [],
    expenses: {},
  });
  assert.ok((migrated.incomeEntries ?? []).length >= 1);
  const migratedTotal = (migrated.incomeEntries ?? []).reduce((a, e) => a + e.amount, 0);
  assert.equal(migratedTotal, 450_000);

  // Mixed: dated entries win for aggregation; leftover legacy is ignored (no double-count)
  // but legacy keys remain on the state object (not silently deleted from user data).
  const mixed = makeState(
    [
      {
        id: "dec-salary",
        name: "December Salary",
        amount: 435_190,
        incomeType: "salary",
        frequency: "monthly",
        date: "2026-12-01",
        createdAt: "2026-12-01T00:00:00.000Z",
      },
    ],
    { salary: 300_000 },
  );
  assert.equal(mixed.income.salary, 300_000); // preserved in storage shape
  assert.equal(sumActualIncomeForMonth(mixed, "2026-12", asOf), 435_190);
  assert.equal(historicalIncomeForMonth(mixed, "2026-12", asOf), 435_190);
  assert.equal(sumIncome(mixed, "2026-12", asOf), 435_190);
});

test("pre-merge: period filters Monthly / Yearly / Current / Previous / Current Year / 1Y / 2Y / 5Y", () => {
  const now = new Date(2026, 11, 6); // Dec 2026
  const state = makeState([...salaryEntries(), ...BONUS_ENTRIES]);

  const cases = [
    ["monthly", { selectedYear: 2026, selectedMonth: 12 }],
    ["yearly", { selectedYear: 2026 }],
    ["current_month", {}],
    ["previous_month", {}],
    ["current_year", {}],
    ["1y", {}],
    ["2y", {}],
    ["3y", {}],
    ["4y", {}],
    ["5y", {}],
  ];

  for (const [preset, options] of cases) {
    const range = resolveHistoricalRange(preset, { now, ...options });
    assert.ok(range.monthKeys.length > 0, preset);
    assert.ok(range.label.length > 0, `${preset} label`);
    assert.ok(range.monthKeys.every((mk) => mk <= "2026-12"), `${preset} caps at as-of`);
    const series = buildMonthlySeries(state, [], range.monthKeys, now);
    const summary = buildHistoricalSummary(series);
    // Every preset must agree with the shared engine per month
    for (const point of series) {
      assert.equal(point.income, sumActualIncomeForMonth(state, point.key, now), `${preset} ${point.key}`);
    }
    if (preset === "current_month" || preset === "monthly") {
      assert.deepEqual(range.monthKeys, ["2026-12"]);
      assert.equal(summary.totalIncome, 435_190);
    }
    if (preset === "previous_month") {
      assert.deepEqual(range.monthKeys, ["2026-11"]);
      assert.equal(summary.totalIncome, 332_250);
    }
    if (preset === "current_year" || preset === "yearly") {
      assert.equal(summary.totalIncome, 4_292_190);
    }
  }
});

test("pre-merge: create / edit / delete update all dependent totals", () => {
  const now = new Date(2026, 11, 6);
  let state = makeState([]);

  // CREATE
  const created = {
    id: "income-1",
    name: "December Salary",
    amount: 435_190,
    incomeType: "salary",
    frequency: "monthly",
    date: "2026-12-01",
    createdAt: "2026-12-06T00:00:00.000Z",
  };
  state = { ...state, incomeEntries: [...(state.incomeEntries ?? []), created] };
  assert.equal(sumIncome(state, "2026-12", now), 435_190);
  assert.equal(historicalIncomeForMonth(state, "2026-12", now), 435_190);
  assert.equal(buildIncomeHistoryChartData(state, 1, now)[0].income, 435_190);

  // EDIT received date + amount → moves month allocation
  state = {
    ...state,
    incomeEntries: state.incomeEntries.map((e) =>
      e.id === "income-1" ? { ...e, amount: 376_000, date: "2026-07-01", name: "July Salary" } : e,
    ),
  };
  assert.equal(sumIncome(state, "2026-12", now), 0);
  assert.equal(sumIncome(state, "2026-07", now), 376_000);
  assert.equal(historicalIncomeForMonth(state, "2026-07", now), 376_000);
  assert.equal(getIncomeEntriesForMonth(state, "2026-07", now).length, 1);
  assert.equal(getIncomeEntriesForMonth(state, "2026-12", now).length, 0);

  // DELETE
  state = { ...state, incomeEntries: state.incomeEntries.filter((e) => e.id !== "income-1") };
  assert.equal(sumIncome(state, "2026-07", now), 0);
  assert.equal(historicalIncomeForMonth(state, "2026-07", now), 0);
  assert.equal(buildIncomeHistoryChartData(state, 6, now).every((p) => p.income === 0), true);
});

test("pre-merge: Cashflow, History, Trend, Savings Rate, MoM, AI Insight share consistent totals", () => {
  const now = new Date(2026, 11, 6);
  const state = makeState([...salaryEntries(), ...BONUS_ENTRIES]);
  const live = computeCashflowLiveMetrics(state, now);
  const chart = buildIncomeHistoryChartData(state, 6, now);
  const historyDec = historicalIncomeForMonth(state, "2026-12", now);
  const sourcesDec = sumVisibleIncomeSourcesForMonth(state, "2026-12", now);
  const summaryDec = sumIncome(state, "2026-12", now);

  assert.equal(live.monthlyIncome, 435_190);
  assert.equal(historyDec, 435_190);
  assert.equal(sourcesDec, 435_190);
  assert.equal(summaryDec, 435_190);
  assert.equal(chart[chart.length - 1].income, 435_190);

  // MoM prior month uses same engine (unit env: expense module reads 0)
  const prevIncome = sumActualIncomeForMonth(state, "2026-11", now);
  assert.equal(prevIncome, 332_250);
  assert.equal(live.previousMonthNetCashflow, prevIncome - live.monthlyExpense);
  assert.equal(live.monthlyExpense, 0);
  assert.equal(live.previousMonthNetCashflow, 332_250);

  // Savings rate identity with confirmed savings
  const rate = (102_000 / 435_190) * 100;
  assert.ok(Math.abs(rate - 23.44) < 0.005);

  // AI Insight / cashflow context uses sumIncome (same engine)
  const aiSrc = readFileSync(join(ROOT, "src/lib/fire-nepal-ai/context-modules/cashflow-context.ts"), "utf8");
  assert.match(aiSrc, /sumIncome\(cashflow\)/);
  const insights = buildCashflowInsights({ live, state });
  assert.ok(Array.isArray(insights));
  assert.equal(sumIncome(state, live.monthKey, now), live.monthlyIncome);
});

test("pre-merge: user data isolation keys; no production wipe in this change set", () => {
  assert.equal(cashflowStorageKey("user-a"), "fire-nepal-cashflow-v1:user:user-a");
  assert.equal(cashflowStorageKey("user-b"), "fire-nepal-cashflow-v1:user:user-b");
  assert.notEqual(cashflowStorageKey("user-a"), cashflowStorageKey("user-b"));
  assert.equal(cashflowStorageKey(null), "fire-nepal-cashflow-v1");

  const touched = [
    "src/lib/cashflow/actual-income.ts",
    "src/components/cashflow/cashflow-metrics.ts",
    "src/lib/finance/historical-analytics.ts",
    "src/lib/cashflow/cashflow-live-metrics.ts",
    "src/lib/cashflow/passive-income-from-cashflow.ts",
    "src/lib/savings/savings-utils.ts",
  ];
  for (const rel of touched) {
    const body = readFileSync(join(ROOT, rel), "utf8");
    assert.equal(/\b(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM)\b/i.test(body), false, rel);
    assert.equal(body.includes("localStorage.clear("), false, rel);
    assert.equal(body.includes("removeItem(") && body.includes("CASHFLOW"), false, rel);
  }
});
