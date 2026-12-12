/**
 * Insurance Engine V2 — simplified formulas, isolation, premium normalization.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { defaultCashflowState } from "../src/components/cashflow/cashflow-storage.ts";
import { computeStableIncomeBasis } from "../src/lib/insurance/insurance-income-basis.ts";
import { computeInsuranceBudgetBasis } from "../src/lib/insurance/insurance-budget-basis.ts";
import {
  computeInsuranceRecommendationV2,
  sumRecurringMonthlyPremiums,
} from "../src/lib/insurance/insurance-engine-v2.ts";
import { defaultInsuranceFamilyProfile } from "../src/lib/insurance/insurance-family-profile.ts";
import { computeInsuranceRecommendation } from "../src/lib/insurance/insurance-engine.ts";

function entry(partial) {
  return {
    id: partial.id ?? `income-${Math.random()}`,
    title: partial.title ?? "Salary",
    amount: partial.amount,
    date: partial.date,
    incomeType: partial.incomeType ?? "salary",
    frequency: partial.frequency ?? "monthly",
    repeatMonthly: false,
    createdAt: partial.date,
  };
}

function budget(partial) {
  return {
    id: partial.id,
    name: partial.name ?? partial.id,
    icon: "🏠",
    category: partial.category ?? "Rent",
    period: partial.period ?? "Monthly",
    amountNpr: partial.amountNpr,
    monthlyBudgetNpr: partial.period === "Yearly" ? Math.round(partial.amountNpr / 12) : partial.amountNpr,
    monthlySpentNpr: 0,
    daysRemaining: 10,
    gradient: "from-emerald-400 to-lime-300",
    notes: "",
    notificationSettings: {
      "50% used": true,
      "75% used": true,
      "90% used": true,
      "100% used": true,
      "Overspend Alert": true,
    },
    aiRecommendation: null,
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function policy(partial) {
  return {
    id: partial.id ?? "p1",
    type: partial.type ?? "life",
    provider: "Test",
    coverageAmountNpr: partial.coverageAmountNpr ?? 0,
    premiumNpr: partial.premiumNpr ?? 0,
    paymentFrequency: partial.paymentFrequency ?? "yearly",
    startDate: "2026-01-01",
    expiryDate: "2030-01-01",
    nominee: "",
    familyMembersCovered: [],
    notes: "",
    documentDataUrl: null,
    documentFileName: null,
    status: partial.status ?? "active",
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function confirmedFamily(overrides = {}) {
  return {
    ...defaultInsuranceFamilyProfile(),
    confirmed: true,
    dependentAdults: 1,
    dependentChildren: 1,
    otherDependents: 0,
    protectionYears: 10,
    confirmedSurvivorIncomeMonthlyNpr: 0,
    recoveryMonths: 12,
    disabilityMonths: 24,
    uncoveredTreatmentCostNpr: 1_000_000,
    estimatedAnnualMedicalNeedNpr: 500_000,
    disabilityBenefitMonthlyNpr: 0,
    confirmedCriticalBenefitsNpr: 0,
    insuranceBudgetMonthlyNpr: 15_000,
    continuingExpenseRecordIds: ["rent", "food"],
    confirmedContinuingExpenses: true,
    ...overrides,
  };
}

test("stable income uses trailing recorded months and excludes bonuses", () => {
  const asOf = new Date("2026-12-06T00:00:00");
  const state = defaultCashflowState();
  state.incomeEntries = [
    entry({ id: "a", amount: 400_000, date: "2026-10-06", incomeType: "salary" }),
    entry({ id: "b", amount: 420_000, date: "2026-11-06", incomeType: "salary" }),
    entry({ id: "c", amount: 435_190, date: "2026-12-05", incomeType: "salary" }),
    entry({ id: "bonus", amount: 28_000, date: "2026-12-01", incomeType: "bonus" }),
  ];
  const basis = computeStableIncomeBasis(state, asOf);
  assert.equal(basis.monthsWithRecords, 3);
  assert.ok(basis.missingMonths >= 8);
  assert.equal(basis.singleMonthOnly, false);
  // Average of 400k, 420k, 435190 — bonus excluded from Dec stable
  const expected = Math.round((400_000 + 420_000 + 435_190) / 3);
  assert.equal(basis.stableAverageMonthlyNpr, expected);
  const dec = basis.months.find((m) => m.monthKey === "2026-12");
  assert.equal(dec.bonusExcludedNpr, 28_000);
  assert.equal(dec.stableActualNpr, 435_190);
});

test("does not invent annualization from a single month for life need", () => {
  const asOf = new Date("2026-12-06T00:00:00");
  const state = defaultCashflowState();
  state.incomeEntries = [entry({ amount: 435_190, date: "2026-12-05" })];
  const income = computeStableIncomeBasis(state, asOf);
  assert.equal(income.singleMonthOnly, true);
  assert.equal(income.stableAverageMonthlyNpr, 435_190);

  const family = confirmedFamily();
  const records = [budget({ id: "rent", amountNpr: 50_000, category: "Rent" }), budget({ id: "food", amountNpr: 30_000, category: "Food" })];
  const budgetBasis = computeInsuranceBudgetBasis(records, family);
  const rec = computeInsuranceRecommendationV2({
    policies: [],
    income,
    budget: budgetBasis,
    family,
  });
  // Life = 80k * 12 * 10 = 9,600,000 — not income × 15
  assert.equal(rec.lifeNeedNpr, 80_000 * 12 * 10);
  assert.notEqual(rec.lifeNeedNpr, 435_190 * 12 * 15);
});

test("budget change updates life need; income change updates affordability only", () => {
  const asOf = new Date("2026-12-06T00:00:00");
  const state = defaultCashflowState();
  state.incomeEntries = [
    entry({ amount: 400_000, date: "2026-11-06" }),
    entry({ amount: 400_000, date: "2026-12-05" }),
  ];
  const income = computeStableIncomeBasis(state, asOf);
  const family = confirmedFamily();
  const low = computeInsuranceBudgetBasis(
    [budget({ id: "rent", amountNpr: 40_000 }), budget({ id: "food", amountNpr: 20_000 })],
    family,
  );
  const high = computeInsuranceBudgetBasis(
    [budget({ id: "rent", amountNpr: 80_000 }), budget({ id: "food", amountNpr: 40_000 })],
    family,
  );
  const a = computeInsuranceRecommendationV2({ policies: [], income, budget: low, family });
  const b = computeInsuranceRecommendationV2({ policies: [], income, budget: high, family });
  assert.equal(a.lifeNeedNpr, 60_000 * 12 * 10);
  assert.equal(b.lifeNeedNpr, 120_000 * 12 * 10);
  assert.ok(b.lifeNeedNpr > a.lifeNeedNpr);

  const richer = defaultCashflowState();
  richer.incomeEntries = [
    entry({ amount: 800_000, date: "2026-11-06" }),
    entry({ amount: 800_000, date: "2026-12-05" }),
  ];
  const richIncome = computeStableIncomeBasis(richer, asOf);
  const c = computeInsuranceRecommendationV2({ policies: [], income: richIncome, budget: low, family });
  assert.equal(c.lifeNeedNpr, a.lifeNeedNpr, "income must not change life need");
  assert.notEqual(c.affordability.stableIncomeMonthlyNpr, a.affordability.stableIncomeMonthlyNpr);
});

test("family dependency / protection years update life need", () => {
  const income = computeStableIncomeBasis(defaultCashflowState(), new Date("2026-12-06"));
  const records = [budget({ id: "rent", amountNpr: 50_000 }), budget({ id: "food", amountNpr: 30_000 })];
  const family5 = confirmedFamily({ protectionYears: 5 });
  const family15 = confirmedFamily({ protectionYears: 15, dependentChildren: 3 });
  const b5 = computeInsuranceBudgetBasis(records, family5);
  const b15 = computeInsuranceBudgetBasis(records, family15);
  const r5 = computeInsuranceRecommendationV2({ policies: [], income, budget: b5, family: family5 });
  const r15 = computeInsuranceRecommendationV2({ policies: [], income, budget: b15, family: family15 });
  assert.equal(r5.lifeNeedNpr, 80_000 * 12 * 5);
  assert.equal(r15.lifeNeedNpr, 80_000 * 12 * 15);
  assert.equal(r15.family.dependentChildren, 3);
});

test("missing family profile yields Assessment Incomplete — not zero dependents", () => {
  const income = computeStableIncomeBasis(defaultCashflowState());
  const family = defaultInsuranceFamilyProfile(); // confirmed=false
  const records = [budget({ id: "rent", amountNpr: 50_000, category: "Rent" })];
  const budgetBasis = computeInsuranceBudgetBasis(records, {
    ...family,
    continuingExpenseRecordIds: ["rent"],
  });
  const rec = computeInsuranceRecommendationV2({
    policies: [],
    income,
    budget: budgetBasis,
    family,
  });
  assert.equal(rec.assessmentIncomplete, true);
  assert.equal(rec.protectionScorePct, null);
  assert.equal(rec.protectionBadge, "Assessment Incomplete");
  assert.equal(rec.lifeNeedNpr, null);
  assert.ok(rec.incompleteReasons.some((r) => /Family Profile|family profile/i.test(r)));
});

test("health incomplete without medical assumption — no invented fixed need; Life still scores", () => {
  const income = computeStableIncomeBasis(defaultCashflowState());
  const family = confirmedFamily({
    estimatedAnnualMedicalNeedNpr: null,
    recoveryMonths: null,
    disabilityMonths: null,
    uncoveredTreatmentCostNpr: null,
  });
  const records = [budget({ id: "rent", amountNpr: 50_000 }), budget({ id: "food", amountNpr: 30_000 })];
  const budgetBasis = computeInsuranceBudgetBasis(records, family);
  const rec = computeInsuranceRecommendationV2({ policies: [], income, budget: budgetBasis, family });
  assert.equal(rec.healthNeedNpr, null);
  assert.ok(rec.pillars.find((p) => p.id === "health")?.incomplete);
  assert.equal(rec.lifeNeedNpr, 80_000 * 12 * 10);
  assert.equal(rec.assessmentIncomplete, false);
  assert.equal(typeof rec.protectionScorePct, "number");
  assert.ok(rec.pillars.find((p) => p.id === "critical_illness")?.incomplete);
  assert.ok(rec.pillars.find((p) => p.id === "disability")?.incomplete);
});

test("existing life cover reduces gap; premium normalization separates one-time", () => {
  const income = computeStableIncomeBasis(defaultCashflowState());
  const family = confirmedFamily();
  const records = [budget({ id: "rent", amountNpr: 50_000 }), budget({ id: "food", amountNpr: 30_000 })];
  const budgetBasis = computeInsuranceBudgetBasis(records, family);
  const policies = [
    policy({ id: "life", type: "life", coverageAmountNpr: 2_000_000, premiumNpr: 120_000, paymentFrequency: "yearly" }),
    policy({ id: "health", type: "health", coverageAmountNpr: 100_000, premiumNpr: 30_000, paymentFrequency: "quarterly" }),
    policy({ id: "ot", type: "other", coverageAmountNpr: 0, premiumNpr: 50_000, paymentFrequency: "one_time" }),
  ];
  const rec = computeInsuranceRecommendationV2({ policies, income, budget: budgetBasis, family });
  assert.equal(rec.lifeNeedNpr, 9_600_000);
  assert.equal(rec.lifeGapNpr, 7_600_000);
  assert.equal(rec.affordability.currentMonthlyRecurringNpr, 10_000 + 10_000); // 120k/12 + 30k/3
  assert.equal(rec.affordability.oneTimePremiumsNpr, 50_000);
  assert.equal(rec.affordability.currentAnnualRecurringNpr, 20_000 * 12);

  const summed = sumRecurringMonthlyPremiums(policies);
  assert.equal(summed.monthlyRecurringNpr, 20_000);
  assert.equal(summed.oneTimeNpr, 50_000);
});

test("legacy V1 engine still exists for return checklist; V2 ignores return/FIRE inputs by API shape", () => {
  // V1 still callable with old inputs (used by return checklist).
  const v1 = computeInsuranceRecommendation([], {
    monthlyIncomeNpr: 435_190,
    monthlyExpenseNpr: 0,
    totalSavingsNpr: 0,
    investableNpr: 0,
    emergencyFundMonths: 6,
    fireGoalNpr: 0,
    fireProgressPct: 50,
    age: 32,
    adults: 1,
    children: 0,
    ssfMonthlyContributionNpr: 1000,
    yearsToReturn: 3,
    returnReadinessPct: 40,
  });
  assert.equal(v1.recommendedLifeCoverageNpr, 50_000_000);
  assert.equal(typeof v1.protectionScorePct, "number");

  // V2 API has no yearsToReturn / fireProgress / investable fields — isolation by contract.
  const keys = Object.keys(
    computeInsuranceRecommendationV2({
      policies: [],
      income: computeStableIncomeBasis(defaultCashflowState()),
      budget: computeInsuranceBudgetBasis([], defaultInsuranceFamilyProfile()),
      family: defaultInsuranceFamilyProfile(),
    }),
  );
  assert.equal(keys.includes("yearsToReturn"), false);
  assert.ok(keys.includes("basedOn"));
});

test("yearly budget normalizes to monthly without double-counting investment category exclusion", () => {
  const family = confirmedFamily({ continuingExpenseRecordIds: ["school"] });
  const records = [
    budget({ id: "school", name: "School", category: "Education", period: "Yearly", amountNpr: 120_000 }),
    budget({ id: "invest", name: "SIP", category: "Investment", period: "Monthly", amountNpr: 50_000 }),
  ];
  const basis = computeInsuranceBudgetBasis(records, family);
  assert.equal(basis.continuingMonthlyNpr, 10_000);
  assert.ok(!basis.lines.some((l) => l.id === "invest" && l.selectedForContinuing));
});

test("pre-merge: life need and all gaps are never negative", () => {
  const income = computeStableIncomeBasis(defaultCashflowState());
  const family = confirmedFamily({
    confirmedSurvivorIncomeMonthlyNpr: 500_000, // far above continuing spend
    confirmedCriticalBenefitsNpr: 50_000_000,
    disabilityBenefitMonthlyNpr: 500_000,
  });
  const records = [budget({ id: "rent", amountNpr: 50_000 }), budget({ id: "food", amountNpr: 30_000 })];
  const budgetBasis = computeInsuranceBudgetBasis(records, family);
  const policies = [
    policy({ id: "life", type: "life", coverageAmountNpr: 100_000_000, premiumNpr: 12_000, paymentFrequency: "yearly" }),
    policy({ id: "ci", type: "critical_illness", coverageAmountNpr: 80_000_000, premiumNpr: 12_000, paymentFrequency: "yearly" }),
    policy({ id: "health", type: "health", coverageAmountNpr: 80_000_000, premiumNpr: 12_000, paymentFrequency: "yearly" }),
  ];
  const rec = computeInsuranceRecommendationV2({ policies, income, budget: budgetBasis, family });
  assert.ok(rec.lifeNeedNpr != null && rec.lifeNeedNpr >= 0);
  for (const p of rec.pillars) {
    if (p.gapNpr != null) assert.ok(p.gapNpr >= 0, `${p.id} gap must be ≥ 0`);
    if (p.requiredNpr != null) assert.ok(p.requiredNpr >= 0, `${p.id} need must be ≥ 0`);
  }
  assert.equal(rec.lifeGapNpr, 0);
});

test("pre-merge: CI and disability benefits deducted once via eligible cover (gross requirements)", () => {
  const income = computeStableIncomeBasis(defaultCashflowState());
  const family = confirmedFamily({
    recoveryMonths: 12,
    uncoveredTreatmentCostNpr: 1_000_000,
    confirmedCriticalBenefitsNpr: 400_000, // non-policy
    disabilityMonths: 24,
    disabilityBenefitMonthlyNpr: 20_000,
  });
  const records = [budget({ id: "rent", amountNpr: 50_000 }), budget({ id: "food", amountNpr: 30_000 })];
  const budgetBasis = computeInsuranceBudgetBasis(records, family);
  const policies = [
    policy({ id: "ci", type: "critical_illness", coverageAmountNpr: 600_000, premiumNpr: 12_000, paymentFrequency: "yearly" }),
  ];
  const rec = computeInsuranceRecommendationV2({ policies, income, budget: budgetBasis, family });

  // Gross CI = 80k*12 + 1M = 1,960,000 (benefits NOT subtracted from gross need)
  assert.equal(rec.criticalNeedNpr, 80_000 * 12 + 1_000_000);
  const ci = rec.pillars.find((p) => p.id === "critical_illness");
  // Eligible counted once: policy CI + confirmed non-policy benefits
  assert.equal(ci.existingNpr, 600_000 + 400_000);
  assert.equal(rec.criticalGapNpr, 1_960_000 - 1_000_000);
  // Score uses gross requirement (not net-of-benefits) so fill is eligible/gross
  assert.equal(ci.fillPct, Math.min(100, Math.round((1_000_000 / 1_960_000) * 100)));
  // Old double-path would use required = gross - benefits and fill = policy / net
  assert.notEqual(ci.fillPct, Math.min(100, Math.round((600_000 / (1_960_000 - 400_000)) * 100)));

  // Gross disability = 80k*24 = 1,920,000; eligible = 20k*24 = 480,000; gap = 1,440,000
  assert.equal(rec.disabilityNeedNpr, 80_000 * 24);
  const dis = rec.pillars.find((p) => p.id === "disability");
  assert.equal(dis.existingNpr, 20_000 * 24);
  assert.equal(rec.disabilityGapNpr, 1_920_000 - 480_000);
  assert.equal(dis.fillPct, Math.min(100, Math.round((480_000 / 1_920_000) * 100)));
  // Old path embedded benefits in need → fill would be 0/net or wrong
  assert.notEqual(rec.disabilityNeedNpr, Math.max(0, 80_000 - 20_000) * 24);
});

test("pre-merge: Budget Planner insurance premiums excluded from continuing; affordability uses policies only", () => {
  const family = confirmedFamily({
    continuingExpenseRecordIds: ["rent", "food", "prem"],
    insuranceBudgetMonthlyNpr: 25_000,
  });
  const records = [
    budget({ id: "rent", amountNpr: 50_000, category: "Rent" }),
    budget({ id: "food", amountNpr: 30_000, category: "Food" }),
    budget({ id: "prem", amountNpr: 20_000, category: "Insurance" }),
  ];
  const basis = computeInsuranceBudgetBasis(records, family);
  assert.equal(basis.continuingMonthlyNpr, 80_000, "insurance premium line must not enter continuing spend");
  assert.ok(!basis.lines.some((l) => l.id === "prem"));

  const income = computeStableIncomeBasis(defaultCashflowState());
  const policies = [
    policy({ id: "life", type: "life", coverageAmountNpr: 1_000_000, premiumNpr: 12_000, paymentFrequency: "yearly" }),
  ];
  const rec = computeInsuranceRecommendationV2({ policies, income, budget: basis, family });
  assert.equal(rec.affordability.currentMonthlyRecurringNpr, 1_000);
  assert.equal(rec.affordability.availableAdditionalBudgetMonthlyNpr, 24_000);
  // Life need uses 80k continuing — not 100k that would include premiums twice
  assert.equal(rec.lifeNeedNpr, 80_000 * 12 * 10);
});

test("pre-merge: family profile storage keys are isolated per authenticated user", async () => {
  const { insuranceFamilyProfileStorageKey, sanitizeInsuranceFamilyProfile } = await import(
    "../src/lib/insurance/insurance-family-profile.ts"
  );
  const a = insuranceFamilyProfileStorageKey("user-aaa");
  const b = insuranceFamilyProfileStorageKey("user-bbb");
  assert.notEqual(a, b);
  assert.match(a, /user:user-aaa$/);
  const dirty = sanitizeInsuranceFamilyProfile({
    confirmed: true,
    dependentAdults: -3,
    dependentChildren: 2.7,
    protectionYears: "10",
    continuingExpenseRecordIds: ["ok", "", 12, "keep"],
  });
  assert.equal(dirty.dependentAdults, 0);
  assert.equal(dirty.dependentChildren, 3);
  assert.equal(dirty.protectionYears, 10);
  assert.deepEqual(dirty.continuingExpenseRecordIds, ["ok", "keep"]);
});

test("UX: Life calculates from essentials without continuingConfirmed or advanced settings", () => {
  const income = computeStableIncomeBasis(defaultCashflowState());
  const family = {
    ...confirmedFamily({
      confirmedContinuingExpenses: false,
      continuingExpenseRecordIds: [],
      estimatedAnnualMedicalNeedNpr: null,
      recoveryMonths: null,
      disabilityMonths: null,
      uncoveredTreatmentCostNpr: null,
      confirmedSurvivorIncomeMonthlyNpr: null,
    }),
  };
  const records = [
    budget({ id: "rent", amountNpr: 50_000, category: "Rent" }),
    budget({ id: "food", amountNpr: 30_000, category: "Food" }),
  ];
  const budgetBasis = computeInsuranceBudgetBasis(records, family);
  assert.ok((budgetBasis.essentialMonthlyNpr ?? 0) > 0 || (budgetBasis.continuingMonthlyNpr ?? 0) > 0);
  const rec = computeInsuranceRecommendationV2({ policies: [], income, budget: budgetBasis, family });
  assert.equal(rec.lifeNeedNpr, 80_000 * 12 * 10);
  assert.equal(rec.lifeGapNpr, 80_000 * 12 * 10);
  assert.equal(rec.assessmentIncomplete, false);
  assert.ok(rec.protectionScorePct != null);
  assert.equal(rec.healthNeedNpr, null);
});

test("UX: module snapshot key list includes insurance_family", async () => {
  const { MODULE_SNAPSHOT_KEYS, isModuleSnapshotKey } = await import("../src/lib/module-snapshots/keys.ts");
  assert.ok(MODULE_SNAPSHOT_KEYS.includes("insurance_family"));
  assert.equal(isModuleSnapshotKey("insurance_family"), true);
});
