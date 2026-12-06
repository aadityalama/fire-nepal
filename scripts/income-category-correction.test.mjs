/**
 * Regression: Income Sources category mapping + Edit Income correction path.
 *
 * Reproduces screenshot evidence where three salary rows were stored under
 * Business / Freelance / Other while annual total stayed correct.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  defaultCashflowState,
  sanitizeCashflowState,
} from "../src/components/cashflow/cashflow-storage.ts";
import {
  parseIncomeForm,
  incomeFormFromEntry,
  defaultIncomeForm,
} from "../src/components/cashflow-workspace/CashflowIncomeFormSheet.tsx";
import {
  sumActualIncomeBySourceForMonths,
  sumActualIncomeForMonths,
  sumIncomeByTypeForMonth,
} from "../src/lib/cashflow/actual-income.ts";
import {
  normalizeIncomeType,
  resolveIncomeType,
  suggestIncomeTypeFromName,
} from "../src/lib/cashflow/income-types.ts";
import {
  historicalIncomeBySourceForMonth,
  listMonthKeysInclusive,
} from "../src/lib/finance/historical-analytics.ts";

const AS_OF = new Date(2026, 11, 6);

const MISCLASSIFIED_SALARY = [
  {
    id: "income-sep-salary-oct6",
    name: "September Salary",
    amount: 454_000,
    incomeType: "business",
    frequency: "once",
    date: "2026-10-06",
    createdAt: "2026-10-06T00:00:00.000Z",
  },
  {
    id: "income-jul-salary-aug6",
    name: "July Salary",
    amount: 400_000,
    incomeType: "freelance",
    frequency: "once",
    date: "2026-08-06",
    createdAt: "2026-08-06T00:00:00.000Z",
  },
  {
    id: "income-jun-salary-jul6",
    name: "June Salary",
    amount: 376_000,
    incomeType: "other",
    frequency: "once",
    date: "2026-07-06",
    createdAt: "2026-07-06T00:00:00.000Z",
  },
];

/** Correctly typed salary totaling NPR 3,034,190 (screenshot Salary bucket before correction). */
const CORRECT_SALARY_REST = [
  {
    id: "income-correct-salary-a",
    name: "Salary (correctly typed)",
    amount: 2_599_000,
    incomeType: "salary",
    frequency: "once",
    date: "2026-11-06",
    createdAt: "2026-11-06T00:00:00.000Z",
  },
  {
    id: "income-correct-salary-b",
    name: "December Salary",
    amount: 435_190,
    incomeType: "salary",
    frequency: "once",
    date: "2026-12-01",
    createdAt: "2026-12-01T00:00:00.000Z",
  },
];

const BONUS = {
  id: "income-bonus",
  name: "Company Bonus",
  amount: 28_000,
  incomeType: "bonus",
  frequency: "once",
  date: "2026-10-12",
  createdAt: "2026-10-12T00:00:00.000Z",
};

function makeState(entries) {
  const state = defaultCashflowState();
  for (const key of Object.keys(state.income)) state.income[key] = 0;
  state.incomeEntries = entries;
  return sanitizeCashflowState(state);
}

function amountFor(sources, id) {
  return sources.find((s) => s.source === id)?.amount ?? 0;
}

test("normalizeIncomeType maps aliases, labels, and legacy keys canonically", () => {
  assert.equal(normalizeIncomeType("salary"), "salary");
  assert.equal(normalizeIncomeType("Salary"), "salary");
  assert.equal(normalizeIncomeType("SALARY"), "salary");
  assert.equal(normalizeIncomeType("businessIncome"), "business");
  assert.equal(normalizeIncomeType("freelanceIncome"), "freelance");
  assert.equal(normalizeIncomeType("socialMediaIncome"), "freelance");
  assert.equal(normalizeIncomeType("Other Income"), "other");
  assert.equal(normalizeIncomeType("Rental Income"), "rental");
  assert.equal(normalizeIncomeType("unknown-xyz"), "other");
});

test("resolveIncomeType prefers incomeType and falls back to legacy incomeSource", () => {
  assert.equal(resolveIncomeType({ incomeType: "bonus" }), "bonus");
  assert.equal(resolveIncomeType({ incomeType: "", incomeSource: "salary" }), "salary");
  assert.equal(resolveIncomeType({ incomeSource: "businessIncome" }), "business");
  assert.equal(resolveIncomeType({}), "other");
});

test("sanitize preserves selected category and recovers legacy incomeSource-only rows", () => {
  const sanitized = sanitizeCashflowState({
    version: 1,
    income: {},
    expenses: {},
    incomeEntries: [
      {
        id: "a",
        name: "Pay",
        amount: 100,
        incomeType: "salary",
        frequency: "once",
        date: "2026-07-06",
        createdAt: "2026-07-06T00:00:00.000Z",
      },
      {
        id: "b",
        name: "Legacy salary",
        amount: 200,
        incomeSource: "salary",
        frequency: "once",
        date: "2026-08-06",
        createdAt: "2026-08-06T00:00:00.000Z",
      },
    ],
  });
  assert.equal(sanitized.incomeEntries[0].incomeType, "salary");
  assert.equal(sanitized.incomeEntries[1].incomeType, "salary");
});

test("before correction: screenshot category totals (Business/Freelance/Other misclassified)", () => {
  const state = makeState([...MISCLASSIFIED_SALARY, ...CORRECT_SALARY_REST, BONUS]);
  const months = listMonthKeysInclusive("2026-01", "2026-12");
  const sources = sumActualIncomeBySourceForMonths(state, months, AS_OF);
  const total = sumActualIncomeForMonths(state, months, AS_OF);

  assert.equal(amountFor(sources, "salary"), 3_034_190);
  assert.equal(amountFor(sources, "business"), 454_000);
  assert.equal(amountFor(sources, "freelance"), 400_000);
  assert.equal(amountFor(sources, "other"), 376_000);
  assert.equal(amountFor(sources, "bonus"), 28_000);
  assert.equal(total, 4_292_190);
  assert.equal(
    sources.reduce((a, s) => a + s.amount, 0),
    total,
    "category sum must equal total income",
  );
});

test("Edit Income correction (user-confirmed) restores expected annual breakdown", () => {
  const corrected = MISCLASSIFIED_SALARY.map((entry) => {
    const form = incomeFormFromEntry(entry);
    // User confirms suggestion → set category to salary, then save.
    assert.equal(suggestIncomeTypeFromName(form.name, form.incomeType), "salary");
    form.incomeType = "salary";
    const parsed = parseIncomeForm(form);
    assert.ok(parsed);
    assert.equal(parsed.incomeType, "salary");
    assert.equal(parsed.amount, entry.amount);
    assert.equal(parsed.date, entry.date);
    return { ...entry, ...parsed };
  });

  const state = makeState([...corrected, ...CORRECT_SALARY_REST, BONUS]);
  const months = listMonthKeysInclusive("2026-01", "2026-12");
  const sources = sumActualIncomeBySourceForMonths(state, months, AS_OF);
  const total = sumActualIncomeForMonths(state, months, AS_OF);

  assert.equal(amountFor(sources, "salary"), 4_264_190);
  assert.equal(amountFor(sources, "bonus"), 28_000);
  assert.equal(amountFor(sources, "business"), 0);
  assert.equal(amountFor(sources, "freelance"), 0);
  assert.equal(amountFor(sources, "other"), 0);
  assert.equal(total, 4_292_190);
  assert.equal(
    sources.reduce((a, s) => a + s.amount, 0),
    total,
  );
  // Zero categories stay hidden
  assert.equal(sources.some((s) => s.source === "business"), false);
  assert.equal(sources.some((s) => s.source === "freelance"), false);
  assert.equal(sources.some((s) => s.source === "other"), false);
});

test("suggestIncomeTypeFromName never auto-applies; titles alone do not become stored type", () => {
  const form = defaultIncomeForm("2026-10-06");
  form.name = "September Salary";
  form.incomeType = "business";
  form.amount = "454000";
  // Suggestion exists…
  assert.equal(suggestIncomeTypeFromName(form.name, form.incomeType), "salary");
  // …but parse still saves the user-selected category until they confirm.
  const parsed = parseIncomeForm(form);
  assert.equal(parsed.incomeType, "business");
});

test("Add/Edit Income always persist the selected canonical category", () => {
  for (const type of ["salary", "bonus", "business", "freelance", "other"]) {
    const form = defaultIncomeForm("2026-07-06");
    form.name = `Test ${type}`;
    form.amount = "1000";
    form.incomeType = type;
    const parsed = parseIncomeForm(form);
    assert.equal(parsed.incomeType, type);
  }
});

test("genuine Business / Freelance / Other income remains supported", () => {
  const state = makeState([
    {
      id: "biz-1",
      name: "Shop draw",
      amount: 50_000,
      incomeType: "business",
      frequency: "once",
      date: "2026-07-15",
      createdAt: "2026-07-15T00:00:00.000Z",
    },
    {
      id: "free-1",
      name: "Contract work",
      amount: 25_000,
      incomeType: "freelance",
      frequency: "once",
      date: "2026-07-20",
      createdAt: "2026-07-20T00:00:00.000Z",
    },
    {
      id: "other-1",
      name: "Gift",
      amount: 5_000,
      incomeType: "other",
      frequency: "once",
      date: "2026-07-22",
      createdAt: "2026-07-22T00:00:00.000Z",
    },
  ]);
  const sources = historicalIncomeBySourceForMonth(state, "2026-07", AS_OF);
  assert.equal(amountFor(sources, "business"), 50_000);
  assert.equal(amountFor(sources, "freelance"), 25_000);
  assert.equal(amountFor(sources, "other"), 5_000);
  assert.equal(sumIncomeByTypeForMonth(state, "2026-07", "salary", AS_OF), 0);
});

test("empty reporting period yields empty sources and zero total", () => {
  const state = makeState([
    {
      id: "future",
      name: "Future Salary",
      amount: 100_000,
      incomeType: "salary",
      frequency: "once",
      date: "2027-01-01",
      createdAt: "2026-12-01T00:00:00.000Z",
    },
  ]);
  const sources = sumActualIncomeBySourceForMonths(state, ["2026-01"], AS_OF);
  assert.deepEqual(sources, []);
  assert.equal(sumActualIncomeForMonths(state, ["2026-01"], AS_OF), 0);
});

test("category edits update History source aggregation immediately for the same dataset", () => {
  const before = makeState(MISCLASSIFIED_SALARY);
  assert.equal(amountFor(historicalIncomeBySourceForMonth(before, "2026-10", AS_OF), "business"), 454_000);

  const after = makeState(
    MISCLASSIFIED_SALARY.map((e) => (e.id === "income-sep-salary-oct6" ? { ...e, incomeType: "salary" } : e)),
  );
  assert.equal(amountFor(historicalIncomeBySourceForMonth(after, "2026-10", AS_OF), "salary"), 454_000);
  assert.equal(amountFor(historicalIncomeBySourceForMonth(after, "2026-10", AS_OF), "business"), 0);
});
