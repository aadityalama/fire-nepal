#!/usr/bin/env node
/**
 * Emergency Fund 3.0 calculation fixtures + Budget Planner SoT sync.
 * Run: npx tsx --test scripts/emergency-fund-engine.test.mjs
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeBudgetPlannerMonthlyTotal } from "../src/lib/budget/monthly-total.ts";
import {
  budgetPlannerSignature,
  findIneligibleEssentialSelections,
  normalizeBudgetForEmergencyFund,
  plannedEmergencyContributionFromBudget,
  resolveMonthlyProtectionBasis,
} from "../src/lib/emergency-fund/budget-integration.ts";
import {
  buildUpcomingAnnualPayments,
  calendarDaysUntilDue,
  resolveAnnualPaymentStatus,
} from "../src/lib/emergency-fund/annual-payments.ts";
import {
  computeDeadlineFundingPlan,
  computeEmergencyFundCore,
  computeMonthlyFundingPlan,
  computeSafetyMilestones,
} from "../src/lib/emergency-fund/calculations.ts";
import { buildEmergencyInsights } from "../src/lib/emergency-fund/insights.ts";
import { runEmergencySimulation } from "../src/lib/emergency-fund/simulator.ts";
import { computeEmergencyFundPlan } from "../src/lib/emergency-fund-plan.ts";
import { defaultCashflowState } from "../src/components/cashflow/cashflow-storage.ts";

function budget({
  id,
  name = id,
  category,
  period,
  amountNpr,
  monthlyBudgetNpr,
}) {
  const monthly =
    monthlyBudgetNpr ?? (period === "Yearly" ? Math.round(amountNpr / 12) : amountNpr);
  return {
    id,
    name,
    icon: "💼",
    category,
    period,
    amountNpr,
    monthlyBudgetNpr: monthly,
    monthlySpentNpr: 0,
    daysRemaining: period === "Yearly" ? 365 : 30,
    gradient: "from-emerald-300 to-lime-300",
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

function approx(actual, expected, tol = 0.02) {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `expected ${expected}, got ${actual}`,
  );
}

describe("Budget Planner Monthly Total SoT", () => {
  it("sums stored monthlyBudgetNpr for monthly + yearly rows once", () => {
    const records = [
      budget({ id: "m1", category: "Rent", period: "Monthly", amountNpr: 100_000 }),
      budget({ id: "y1", category: "Insurance", period: "Yearly", amountNpr: 120_000 }),
      budget({ id: "sip", category: "Investment", period: "Monthly", amountNpr: 15_000 }),
    ];
    assert.equal(computeBudgetPlannerMonthlyTotal(records), 100_000 + 10_000 + 15_000);
  });

  it("ignores zero/empty rows safely", () => {
    assert.equal(computeBudgetPlannerMonthlyTotal([]), 0);
    assert.equal(
      computeBudgetPlannerMonthlyTotal([
        budget({ id: "z", category: "Other", period: "Monthly", amountNpr: 0, monthlyBudgetNpr: 0 }),
      ]),
      0,
    );
  });
});

describe("Audit Case A — independent yearly obligations via Budget Planner SoT", () => {
  it("matches Budget Planner monthly total (rounded yearly monthlyBudgetNpr)", () => {
    const records = [
      budget({ id: "m1", name: "Monthly total", category: "Other", period: "Monthly", amountNpr: 119_000 }),
      budget({ id: "y1", name: "Annual obligations", category: "Insurance", period: "Yearly", amountNpr: 275_109 }),
    ];
    const breakdown = normalizeBudgetForEmergencyFund(records);
    const plannerTotal = computeBudgetPlannerMonthlyTotal(records);

    approx(breakdown.grossMonthlyBudgetNpr, 119_000);
    approx(breakdown.yearlyBudgetTotalNpr, 275_109);
    approx(breakdown.annualMonthlyEquivalentNpr, 275_109 / 12);
    approx(breakdown.additionalAnnualMonthlyAllocationsNpr, 275_109 / 12);
    assert.equal(breakdown.roundedAnnualMonthlyEquivalentNpr, Math.round(275_109 / 12)); // 22,926
    assert.equal(plannerTotal, 119_000 + 22_926);
    assert.equal(breakdown.budgetPlannerMonthlyTotalNpr, plannerTotal);
    assert.equal(breakdown.totalNormalizedBudgetNpr, plannerTotal);
    assert.equal(breakdown.effectiveMonthlyBudgetNpr, plannerTotal);
    assert.equal(breakdown.annualAllocationsAlreadyIncludedNpr, 0);
    assert.equal(breakdown.isProvisional, false);

    const full = resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []);
    assert.equal(full.finalMonthlyProtectionBasisNpr, plannerTotal);

    const splitRecords = [
      budget({ id: "m1", category: "Other", period: "Monthly", amountNpr: 119_000 }),
      budget({ id: "y-a", category: "Insurance", period: "Yearly", amountNpr: 126_000 }),
      budget({ id: "y-b", category: "Education", period: "Yearly", amountNpr: 149_109 }),
    ];
    const splitYearly = normalizeBudgetForEmergencyFund(splitRecords);
    // 126000/12 exact = 10500; 149109/12 exact = 12425.75; sum = 22925.75
    approx(splitYearly.annualMonthlyEquivalentNpr, 22_925.75);
    // Per-row rounded SoT: 119000 + 10500 + 12426 = 141926
    assert.equal(splitYearly.roundedAnnualMonthlyEquivalentNpr, 10_500 + 12_426);
    assert.equal(splitYearly.budgetPlannerMonthlyTotalNpr, 141_926);
    assert.equal(splitYearly.effectiveMonthlyBudgetNpr, 141_926);
  });
});

describe("Audit Case B — Full Lifestyle includes Emergency contribution (Budget Planner SoT)", () => {
  it("keeps Emergency category inside Full Lifestyle while tracking it for funding plan", () => {
    const records = [
      budget({ id: "m-live", name: "Living", category: "Rent", period: "Monthly", amountNpr: 109_000 }),
      budget({
        id: "m-ef",
        name: "Emergency Fund",
        category: "Emergency",
        period: "Monthly",
        amountNpr: 10_000,
      }),
      budget({ id: "y1", name: "Annual obligations", category: "Insurance", period: "Yearly", amountNpr: 275_109 }),
    ];
    const breakdown = normalizeBudgetForEmergencyFund(records);
    const plannerTotal = computeBudgetPlannerMonthlyTotal(records); // 109000+10000+22926 = 141926
    approx(breakdown.grossMonthlyBudgetNpr, 119_000);
    approx(breakdown.emergencyFundContributionExcludedNpr, 10_000);
    assert.equal(breakdown.budgetPlannerMonthlyTotalNpr, plannerTotal);
    assert.equal(breakdown.totalNormalizedBudgetNpr, plannerTotal);
    assert.equal(plannedEmergencyContributionFromBudget(breakdown), 10_000);

    const full = resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []);
    assert.equal(full.finalMonthlyProtectionBasisNpr, plannerTotal);

    const reserve = 120_000;
    const three = computeEmergencyFundCore({
      monthlyProtectionBasisNpr: full.finalMonthlyProtectionBasisNpr,
      protectionMonths: 3,
      designatedReserveNpr: reserve,
    });
    const six = computeEmergencyFundCore({
      monthlyProtectionBasisNpr: full.finalMonthlyProtectionBasisNpr,
      protectionMonths: 6,
      designatedReserveNpr: reserve,
    });
    const twelve = computeEmergencyFundCore({
      monthlyProtectionBasisNpr: full.finalMonthlyProtectionBasisNpr,
      protectionMonths: 12,
      designatedReserveNpr: reserve,
    });

    assert.equal(three.emergencyFundTargetNpr, plannerTotal * 3);
    assert.equal(six.emergencyFundTargetNpr, plannerTotal * 6);
    assert.equal(twelve.emergencyFundTargetNpr, plannerTotal * 12);

    // Importing planned contribution must not change protection basis or reserve.
    const afterImport = resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []);
    assert.equal(afterImport.finalMonthlyProtectionBasisNpr, plannerTotal);
  });
});

describe("Audit Case C — Essential Only exact basis", () => {
  it("sums only selected essential lines from the same normalized dataset", () => {
    const records = [
      budget({ id: "rent", name: "Home Rent", category: "Rent", period: "Monthly", amountNpr: 14_000 }),
      budget({ id: "school", name: "School Fee", category: "Education", period: "Monthly", amountNpr: 10_000 }),
      budget({ id: "home", name: "Home Expenses", category: "Utilities", period: "Monthly", amountNpr: 20_000 }),
      budget({
        id: "life",
        name: "Life Insurance",
        category: "Insurance",
        period: "Yearly",
        amountNpr: 126_000,
      }),
      budget({ id: "fun", name: "Entertainment", category: "Entertainment", period: "Monthly", amountNpr: 50_000 }),
      budget({
        id: "ef",
        name: "Emergency Fund",
        category: "Emergency",
        period: "Monthly",
        amountNpr: 10_000,
      }),
    ];
    const breakdown = normalizeBudgetForEmergencyFund(records);
    // Life insurance monthly exact = 10500; eligible and selectable.
    const life = breakdown.protectionEligibleLines.find((l) => l.id === "life");
    assert.ok(life);
    assert.equal(life.inclusion, "included");
    approx(life.monthlyEquivalentNpr, 10_500);

    // Emergency contribution never enters essential selectable set.
    assert.ok(!breakdown.protectionEligibleLines.some((l) => l.id === "ef"));

    // Full Lifestyle still matches Budget Planner (includes Emergency + yearly monthlyBudgetNpr).
    const plannerTotal = computeBudgetPlannerMonthlyTotal(records);
    const full = resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []);
    assert.equal(full.finalMonthlyProtectionBasisNpr, plannerTotal);

    const essential = resolveMonthlyProtectionBasis(breakdown, "essential_survival", [
      "rent",
      "school",
      "home",
      "life",
    ]);
    approx(essential.finalMonthlyProtectionBasisNpr, 54_500);

    const three = computeEmergencyFundCore({
      monthlyProtectionBasisNpr: 54_500,
      protectionMonths: 3,
      designatedReserveNpr: 120_000,
    });
    const six = computeEmergencyFundCore({
      monthlyProtectionBasisNpr: 54_500,
      protectionMonths: 6,
      designatedReserveNpr: 120_000,
    });
    const nine = computeEmergencyFundCore({
      monthlyProtectionBasisNpr: 54_500,
      protectionMonths: 9,
      designatedReserveNpr: 120_000,
    });
    const twelve = computeEmergencyFundCore({
      monthlyProtectionBasisNpr: 54_500,
      protectionMonths: 12,
      designatedReserveNpr: 120_000,
    });

    assert.equal(three.emergencyFundTargetNpr, 163_500);
    assert.equal(six.emergencyFundTargetNpr, 327_000);
    assert.equal(nine.emergencyFundTargetNpr, 490_500);
    assert.equal(twelve.emergencyFundTargetNpr, 654_000);
  });
});

describe("Audit Case D — already included annual allocations", () => {
  it("near-matching yearly/12 alone still includes yearly; only user decision labels Essential eligibility", () => {
    const records = [
      budget({ id: "m-ins", category: "Insurance", period: "Monthly", amountNpr: 10_000 }),
      budget({ id: "m-rent", category: "Rent", period: "Monthly", amountNpr: 50_000 }),
      budget({ id: "y-ins", category: "Insurance", period: "Yearly", amountNpr: 120_000 }),
    ];
    const auto = normalizeBudgetForEmergencyFund(records);
    // Category + amount match is review-only — yearly stays in Additional Annual analytics.
    assert.equal(auto.annualAllocationsAlreadyIncludedNpr, 0);
    assert.equal(auto.additionalAnnualMonthlyAllocationsNpr, 10_000);
    // Full Lifestyle SoT = Budget Planner total (includes yearly monthlyBudgetNpr).
    assert.equal(auto.totalNormalizedBudgetNpr, 70_000);
    assert.equal(auto.isProvisional, true);

    const decided = normalizeBudgetForEmergencyFund(records, {
      yearlyAllocationDecisions: {
        "y-ins": {
          resolution: "already_included",
          linkedMonthlyRecordId: "m-ins",
          updatedAt: "2026-11-26T00:00:00.000Z",
        },
      },
    });
    assert.equal(decided.annualAllocationsAlreadyIncludedNpr, 10_000);
    assert.equal(decided.additionalAnnualMonthlyAllocationsNpr, 0);
    // SoT must not shrink below Budget Planner Monthly Total.
    assert.equal(decided.totalNormalizedBudgetNpr, 70_000);
    assert.equal(
      resolveMonthlyProtectionBasis(decided, "full_lifestyle", []).finalMonthlyProtectionBasisNpr,
      70_000,
    );
    // Yearly drops from Essential-selectable pool only.
    assert.equal(decided.protectionEligibleLines.some((l) => l.id === "y-ins"), false);
  });
});

describe("Audit Case E — planned EF contribution never raises reserve", () => {
  it("keeps reserve unchanged when contribution is imported to funding plan", () => {
    const cashflow = { ...defaultCashflowState(), emergencyCashReserve: 120_000 };
    const breakdown = normalizeBudgetForEmergencyFund([
      budget({ id: "m1", category: "Rent", period: "Monthly", amountNpr: 100_000 }),
      budget({ id: "ef", category: "Emergency", period: "Monthly", amountNpr: 10_000 }),
    ]);
    const full = resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []);
    assert.equal(full.finalMonthlyProtectionBasisNpr, 110_000);

    const planBefore = computeEmergencyFundPlan(cashflow, {
      monthlyProtectionBasisNpr: full.finalMonthlyProtectionBasisNpr,
      plannedMonthlyContributionNpr: null,
    });
    const planAfter = computeEmergencyFundPlan(cashflow, {
      monthlyProtectionBasisNpr: full.finalMonthlyProtectionBasisNpr,
      plannedMonthlyContributionNpr: plannedEmergencyContributionFromBudget(breakdown),
    });

    assert.equal(planBefore.recommendedTarget, planAfter.recommendedTarget);
    assert.equal(planBefore.currentAmount, planAfter.currentAmount);
    assert.equal(planAfter.recommendedMonthlyContribution, 10_000);
  });
});

describe("Audit Case F — mode switch does not change reserve", () => {
  it("keeps current reserve identical across Full Lifestyle and Essential modes", () => {
    const cashflow = { ...defaultCashflowState(), emergencyCashReserve: 120_000 };
    const breakdown = normalizeBudgetForEmergencyFund([
      budget({ id: "rent", category: "Rent", period: "Monthly", amountNpr: 40_000 }),
      budget({ id: "fun", category: "Entertainment", period: "Monthly", amountNpr: 20_000 }),
    ]);
    const full = resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []);
    const essential = resolveMonthlyProtectionBasis(breakdown, "essential_survival", ["rent"]);

    const planFull = computeEmergencyFundPlan(cashflow, {
      monthlyProtectionBasisNpr: full.finalMonthlyProtectionBasisNpr,
    });
    const planEssential = computeEmergencyFundPlan(cashflow, {
      monthlyProtectionBasisNpr: essential.finalMonthlyProtectionBasisNpr,
    });

    assert.equal(planFull.currentAmount, 120_000);
    assert.equal(planEssential.currentAmount, 120_000);
    assert.notEqual(planFull.recommendedTarget, planEssential.recommendedTarget);
  });
});

describe("Provisional same-category yearly is included, not dropped", () => {
  it("includes mismatched same-category yearly and flags for review", () => {
    const breakdown = normalizeBudgetForEmergencyFund([
      budget({ id: "m-ins", name: "Monthly insurance buffer", category: "Insurance", period: "Monthly", amountNpr: 2_000 }),
      budget({ id: "y-ins", name: "Life Insurance", category: "Insurance", period: "Yearly", amountNpr: 126_000 }),
      budget({ id: "m-rent", name: "Rent", category: "Rent", period: "Monthly", amountNpr: 50_000 }),
    ]);

    approx(breakdown.additionalAnnualMonthlyAllocationsNpr, 10_500);
    assert.equal(breakdown.totalNormalizedBudgetNpr, 62_500);
    assert.equal(breakdown.isProvisional, true);
    assert.equal(breakdown.provisionalLines.length, 1);

    const essential = resolveMonthlyProtectionBasis(breakdown, "essential_survival", ["y-ins", "m-rent"]);
    // Life insurance is selectable because it is included in the canonical dataset.
    approx(essential.finalMonthlyProtectionBasisNpr, 60_500);
  });

  it("persists user already_included decisions without shrinking Full Lifestyle SoT", () => {
    const records = [
      budget({ id: "m-ins", category: "Insurance", period: "Monthly", amountNpr: 2_000 }),
      budget({ id: "y-ins", category: "Insurance", period: "Yearly", amountNpr: 126_000 }),
      budget({ id: "m-rent", category: "Rent", period: "Monthly", amountNpr: 50_000 }),
    ];
    const resolved = normalizeBudgetForEmergencyFund(records, {
      yearlyAllocationDecisions: {
        "y-ins": {
          resolution: "already_included",
          linkedMonthlyRecordId: "m-ins",
          updatedAt: "2026-11-26T00:00:00.000Z",
        },
      },
    });
    assert.equal(resolved.additionalAnnualMonthlyAllocationsNpr, 0);
    assert.equal(resolved.annualAllocationsAlreadyIncludedNpr, 10_500);
    assert.equal(resolved.isProvisional, false);
    assert.equal(resolved.totalNormalizedBudgetNpr, 62_500);
    assert.equal(
      resolveMonthlyProtectionBasis(resolved, "full_lifestyle", []).finalMonthlyProtectionBasisNpr,
      62_500,
    );
  });

  it("persists explicit separate decision without provisional flag", () => {
    const resolved = normalizeBudgetForEmergencyFund(
      [
        budget({ id: "m-ins", category: "Insurance", period: "Monthly", amountNpr: 2_000 }),
        budget({ id: "y-ins", category: "Insurance", period: "Yearly", amountNpr: 126_000 }),
      ],
      {
        yearlyAllocationDecisions: {
          "y-ins": {
            resolution: "separate",
            updatedAt: "2026-11-26T00:00:00.000Z",
          },
        },
      },
    );
    approx(resolved.additionalAnnualMonthlyAllocationsNpr, 10_500);
    assert.equal(resolved.isProvisional, false);
  });
});

describe("Final normalization — Budget Planner SoT + Essential filtering", () => {
  const fixtureIndependent = () => [
    budget({ id: "living", category: "Housing", period: "Monthly", amountNpr: 86_074 }),
    budget({ id: "ins-m", category: "Insurance", period: "Monthly", amountNpr: 10_500 }),
    budget({ id: "edu-m", category: "Education", period: "Monthly", amountNpr: 7_500 }),
    budget({ id: "tax-m", category: "Taxes", period: "Monthly", amountNpr: 4_926 }),
    budget({ id: "ef", category: "Emergency", period: "Monthly", amountNpr: 10_000 }),
    budget({ id: "ins-y", name: "Life insurance", category: "Insurance", period: "Yearly", amountNpr: 125_994 }),
    budget({ id: "edu-y", name: "School admission", category: "Education", period: "Yearly", amountNpr: 90_000 }),
    budget({ id: "tax-y", name: "Annual tax", category: "Taxes", period: "Yearly", amountNpr: 59_115 }),
  ];

  it("Full Lifestyle equals Budget Planner monthly total including Emergency + yearly", () => {
    const records = fixtureIndependent();
    const breakdown = normalizeBudgetForEmergencyFund(records);
    const plannerTotal = computeBudgetPlannerMonthlyTotal(records);
    approx(breakdown.grossMonthlyBudgetNpr, 119_000);
    approx(breakdown.yearlyBudgetTotalNpr, 275_109);
    approx(breakdown.annualMonthlyEquivalentNpr, 22_925.75);
    approx(breakdown.additionalAnnualMonthlyAllocationsNpr, 22_925.75);
    assert.equal(breakdown.annualAllocationsAlreadyIncludedNpr, 0);
    approx(breakdown.emergencyFundContributionExcludedNpr, 10_000);
    assert.equal(breakdown.budgetPlannerMonthlyTotalNpr, plannerTotal);
    assert.equal(breakdown.totalNormalizedBudgetNpr, plannerTotal);
    assert.equal(breakdown.isProvisional, true);

    const full = resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []);
    assert.equal(full.finalMonthlyProtectionBasisNpr, plannerTotal);
  });

  it("allows yearly insurance in Essential Only from the eligible set", () => {
    const breakdown = normalizeBudgetForEmergencyFund(fixtureIndependent());
    const essential = resolveMonthlyProtectionBasis(breakdown, "essential_survival", [
      "ins-m",
      "edu-m",
      "ins-y",
    ]);
    // 10500 + 7500 + 10499.5
    approx(essential.finalMonthlyProtectionBasisNpr, 28_499.5);
    assert.ok(essential.selectedLines.some((l) => l.id === "ins-y"));
  });

  it("honors linked decisions for Essential eligibility without shrinking Full Lifestyle SoT", () => {
    const records = fixtureIndependent();
    const breakdown = normalizeBudgetForEmergencyFund(records, {
      yearlyAllocationDecisions: {
        "ins-y": {
          resolution: "linked",
          linkedMonthlyRecordId: "ins-m",
          updatedAt: "2026-11-26T00:00:00.000Z",
        },
      },
    });
    const insY = breakdown.allLines.find((l) => l.id === "ins-y");
    assert.equal(insY?.inclusion, "already_included");
    assert.equal(insY?.classificationSource, "user_decision");
    approx(breakdown.annualAllocationsAlreadyIncludedNpr, 10_499.5);
    assert.equal(
      breakdown.protectionEligibleLines.some((l) => l.id === "ins-y"),
      false,
    );
    assert.equal(
      resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []).finalMonthlyProtectionBasisNpr,
      computeBudgetPlannerMonthlyTotal(records),
    );
  });

  it("preserves essentialRecordIds and warns when a selection becomes ineligible", () => {
    const records = fixtureIndependent();
    const open = normalizeBudgetForEmergencyFund(records);
    const selected = ["ins-y", "edu-y", "living"];
    assert.equal(findIneligibleEssentialSelections(open, selected).length, 0);

    const closed = normalizeBudgetForEmergencyFund(records, {
      yearlyAllocationDecisions: {
        "ins-y": {
          resolution: "already_included",
          updatedAt: "2026-11-26T00:00:00.000Z",
        },
      },
    });
    const ineligible = findIneligibleEssentialSelections(closed, selected);
    assert.equal(ineligible.length, 1);
    assert.equal(ineligible[0].id, "ins-y");
    assert.deepEqual(selected, ["ins-y", "edu-y", "living"]);
  });

  it("treats decision reset (missing entry) as independent included again", () => {
    const records = fixtureIndependent();
    const withDecision = normalizeBudgetForEmergencyFund(records, {
      yearlyAllocationDecisions: {
        "ins-y": {
          resolution: "already_included",
          updatedAt: "2026-11-26T00:00:00.000Z",
        },
      },
    });
    assert.ok(withDecision.annualAllocationsAlreadyIncludedNpr > 0);

    const reset = normalizeBudgetForEmergencyFund(records, {
      yearlyAllocationDecisions: {},
    });
    approx(reset.additionalAnnualMonthlyAllocationsNpr, 22_925.75);
    assert.equal(reset.annualAllocationsAlreadyIncludedNpr, 0);
    assert.equal(reset.allLines.find((l) => l.id === "ins-y")?.inclusion, "included");
  });

  it("does not emit budget decrease insight for normalization-only deltas", () => {
    const breakdown = normalizeBudgetForEmergencyFund(fixtureIndependent());
    const core = computeEmergencyFundCore({
      monthlyProtectionBasisNpr: breakdown.totalNormalizedBudgetNpr,
      protectionMonths: 3,
      designatedReserveNpr: 140_000,
    });
    const milestones = computeSafetyMilestones(
      breakdown.totalNormalizedBudgetNpr,
      140_000,
    );
    const blocked = buildEmergencyInsights({
      breakdown,
      core,
      mode: "full_lifestyle",
      milestones,
      fundingPlan: null,
      upcomingPayments: [],
      previousEffectiveMonthlyBudgetNpr: 119_000,
      budgetPlannerChanged: false,
    });
    assert.equal(blocked.some((i) => i.id === "budget-change"), false);

    const allowed = buildEmergencyInsights({
      breakdown,
      core,
      mode: "full_lifestyle",
      milestones,
      fundingPlan: null,
      upcomingPayments: [],
      previousEffectiveMonthlyBudgetNpr: 119_000,
      budgetPlannerChanged: true,
    });
    assert.equal(allowed.some((i) => i.id === "budget-change"), true);
  });

  it("builds a stable budget planner signature for change detection", () => {
    const a = budgetPlannerSignature(fixtureIndependent());
    const b = budgetPlannerSignature(fixtureIndependent());
    assert.equal(a, b);
    const edited = fixtureIndependent();
    edited[0] = budget({
      id: "living",
      category: "Housing",
      period: "Monthly",
      amountNpr: 84_000,
    });
    assert.notEqual(budgetPlannerSignature(edited), a);
  });
});

describe("Production regression — NPR 141,927 Budget Planner vs 109,000 EF bug", () => {
  /**
   * Confirmed production composition that produced the NPR 32,927 gap:
   * - Monthly living: 109,000
   * - Monthly Emergency contribution: 10,000
   * - Yearly obligations monthlyBudgetNpr: 22,927 (amount 275,124)
   * Budget Planner Monthly Total = 141,927
   * Old Full Lifestyle basis = 109,000 (dropped Emergency + yearly)
   */
  const productionRecords = () => [
    budget({ id: "m-live", category: "Rent", period: "Monthly", amountNpr: 109_000 }),
    budget({ id: "m-ef", category: "Emergency", period: "Monthly", amountNpr: 10_000 }),
    budget({ id: "y1", category: "Insurance", period: "Yearly", amountNpr: 275_124 }),
  ];

  it("reconciles the NPR 32,927 gap and matches Budget Planner Monthly Total", () => {
    const records = productionRecords();
    const plannerTotal = computeBudgetPlannerMonthlyTotal(records);
    assert.equal(plannerTotal, 141_927);
    assert.equal(plannerTotal - 109_000, 32_927);

    // Simulate the historical under-count path: already_included yearly + Emergency omitted.
    const broken = normalizeBudgetForEmergencyFund(records, {
      yearlyAllocationDecisions: {
        y1: {
          resolution: "already_included",
          updatedAt: "2026-12-01T00:00:00.000Z",
        },
      },
    });
    // Old engine would have used eligible-only sum ≈ 109,000; SoT must stay at planner total.
    assert.equal(broken.budgetPlannerMonthlyTotalNpr, 141_927);
    assert.equal(
      resolveMonthlyProtectionBasis(broken, "full_lifestyle", []).finalMonthlyProtectionBasisNpr,
      141_927,
    );
  });

  it("matches expected protection targets and 12-month metrics", () => {
    const records = productionRecords();
    const breakdown = normalizeBudgetForEmergencyFund(records);
    const full = resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []);
    const basis = full.finalMonthlyProtectionBasisNpr;
    assert.equal(basis, 141_927);

    const reserve = 2_242_000;
    const targets = [1, 3, 6, 9, 12].map((months) =>
      computeEmergencyFundCore({
        monthlyProtectionBasisNpr: basis,
        protectionMonths: months,
        designatedReserveNpr: reserve,
      }),
    );

    assert.equal(targets[0].emergencyFundTargetNpr, 141_927);
    assert.equal(targets[1].emergencyFundTargetNpr, 425_781);
    assert.equal(targets[2].emergencyFundTargetNpr, 851_562);
    assert.equal(targets[3].emergencyFundTargetNpr, 1_277_343);
    assert.equal(targets[4].emergencyFundTargetNpr, 1_703_124);

    const twelve = targets[4];
    approx(twelve.fundingProgressPct ?? 0, 131.64, 0.01);
    approx(twelve.safetyRunwayMonths ?? 0, 15.8, 0.01);
    assert.equal(twelve.approximateProtectionDays, 474);
    assert.equal(twelve.excessReserveNpr, 538_876);
    assert.equal(twelve.visualFundingProgressPct, 100);
    assert.equal(twelve.remainingShortfallNpr, 0);
  });

  it("stays synchronized after add / edit / delete of budget rows", () => {
    let records = productionRecords();
    let breakdown = normalizeBudgetForEmergencyFund(records);
    assert.equal(
      resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []).finalMonthlyProtectionBasisNpr,
      141_927,
    );

    // Add monthly SIP
    records = [
      ...records,
      budget({ id: "sip", category: "Investment", period: "Monthly", amountNpr: 5_000 }),
    ];
    breakdown = normalizeBudgetForEmergencyFund(records);
    assert.equal(
      resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []).finalMonthlyProtectionBasisNpr,
      146_927,
    );

    // Edit living expense
    records = records.map((r) =>
      r.id === "m-live"
        ? budget({ id: "m-live", category: "Rent", period: "Monthly", amountNpr: 110_000 })
        : r,
    );
    breakdown = normalizeBudgetForEmergencyFund(records);
    assert.equal(
      resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []).finalMonthlyProtectionBasisNpr,
      147_927,
    );

    // Delete SIP
    records = records.filter((r) => r.id !== "sip");
    breakdown = normalizeBudgetForEmergencyFund(records);
    assert.equal(
      resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []).finalMonthlyProtectionBasisNpr,
      142_927,
    );

    // Update yearly insurance
    records = records.map((r) =>
      r.id === "y1"
        ? budget({ id: "y1", category: "Insurance", period: "Yearly", amountNpr: 240_000 })
        : r,
    );
    breakdown = normalizeBudgetForEmergencyFund(records);
    assert.equal(
      resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []).finalMonthlyProtectionBasisNpr,
      110_000 + 10_000 + 20_000,
    );
  });

  it("isolates user A and user B budget sets", () => {
    const userA = productionRecords();
    const userB = [
      budget({ id: "b-live", category: "Rent", period: "Monthly", amountNpr: 50_000 }),
    ];
    const a = resolveMonthlyProtectionBasis(
      normalizeBudgetForEmergencyFund(userA),
      "full_lifestyle",
      [],
    ).finalMonthlyProtectionBasisNpr;
    const b = resolveMonthlyProtectionBasis(
      normalizeBudgetForEmergencyFund(userB),
      "full_lifestyle",
      [],
    ).finalMonthlyProtectionBasisNpr;
    assert.equal(a, 141_927);
    assert.equal(b, 50_000);
    assert.notEqual(a, b);
  });
});

describe("SIP, insurance, zero and empty budgets", () => {
  it("includes SIP and insurance allocations in Full Lifestyle SoT", () => {
    const records = [
      budget({ id: "rent", category: "Rent", period: "Monthly", amountNpr: 40_000 }),
      budget({ id: "sip", category: "Investment", period: "Monthly", amountNpr: 20_000 }),
      budget({ id: "ins", category: "Insurance", period: "Yearly", amountNpr: 60_000 }),
    ];
    const breakdown = normalizeBudgetForEmergencyFund(records);
    assert.equal(breakdown.effectiveMonthlyBudgetNpr, 65_000);
    assert.equal(
      resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []).finalMonthlyProtectionBasisNpr,
      65_000,
    );
  });

  it("handles empty and zero budgets without NaN/Infinity", () => {
    const empty = normalizeBudgetForEmergencyFund([]);
    assert.equal(empty.hasBudgetData, false);
    assert.equal(empty.effectiveMonthlyBudgetNpr, 0);
    const full = resolveMonthlyProtectionBasis(empty, "full_lifestyle", []);
    assert.equal(full.finalMonthlyProtectionBasisNpr, 0);

    const core = computeEmergencyFundCore({
      monthlyProtectionBasisNpr: 0,
      protectionMonths: 12,
      designatedReserveNpr: 100_000,
    });
    assert.equal(core.fundingProgressPct, null);
    assert.equal(core.safetyRunwayMonths, null);
    assert.equal(core.approximateProtectionDays, null);
    assert.ok(Number.isFinite(core.excessReserveNpr));
  });
});

describe("Annual payment due-date status", () => {
  it("labels Nov 8 as overdue by 18 days on Nov 26", () => {
    const now = new Date(2026, 10, 26); // Nov 26, 2026 local
    assert.equal(calendarDaysUntilDue("2026-11-08", now), -18);
    const status = resolveAnnualPaymentStatus({
      daysUntil: -18,
      amountNpr: 125_994,
      reservedNpr: 0,
    });
    assert.equal(status.status, "overdue");
    assert.equal(status.statusLabel, "Overdue by 18 days");

    const rows = buildUpcomingAnnualPayments(
      [
        {
          id: "pol-1",
          name: "Annual premium",
          dueDate: "2026-11-08",
          amountNpr: 125_994,
        },
        {
          id: "pol-1",
          name: "Annual premium duplicate",
          dueDate: "2026-11-08",
          amountNpr: 125_994,
        },
      ],
      now,
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "overdue");
    assert.equal(rows[0].statusLabel, "Overdue by 18 days");
  });

  it("does not invent paid status without evidence", () => {
    const status = resolveAnnualPaymentStatus({
      daysUntil: 10,
      amountNpr: 100_000,
      reservedNpr: 0,
    });
    assert.equal(status.status, "upcoming");
  });
});

describe("Legacy regression fixtures", () => {
  it("TEST B separate annual obligations still add yearly monthly equivalents via SoT", () => {
    const records = [
      budget({ id: "m1", category: "Rent", period: "Monthly", amountNpr: 141_927 }),
      budget({ id: "y1", category: "Education", period: "Yearly", amountNpr: 144_000 }),
    ];
    const breakdown = normalizeBudgetForEmergencyFund(records);
    assert.equal(breakdown.annualMonthlyEquivalentNpr, 12_000);
    assert.equal(breakdown.effectiveMonthlyBudgetNpr, 153_927);
  });

  it("TEST D yearly projection labels analytics but Full Lifestyle keeps Budget Planner SoT", () => {
    const records = [
      budget({ id: "m1", category: "Rent", period: "Monthly", amountNpr: 60_000 }),
      budget({ id: "m2", category: "Food", period: "Monthly", amountNpr: 40_000 }),
      budget({ id: "y1", category: "Rent", period: "Yearly", amountNpr: 720_000 }),
      budget({ id: "y2", category: "Food", period: "Yearly", amountNpr: 480_000 }),
    ];
    const breakdown = normalizeBudgetForEmergencyFund(records);
    assert.equal(breakdown.originalMonthlyBudgetNpr, 100_000);
    assert.equal(breakdown.yearlyBudgetTotalNpr, 1_200_000);
    assert.equal(breakdown.yearlyProjectionDuplicateNpr, 100_000);
    // Budget Planner Monthly Total includes yearly monthlyBudgetNpr rows.
    assert.equal(breakdown.effectiveMonthlyBudgetNpr, 200_000);
    assert.equal(
      resolveMonthlyProtectionBasis(breakdown, "full_lifestyle", []).finalMonthlyProtectionBasisNpr,
      200_000,
    );
  });

  it("TEST I / J funding plans", () => {
    const plan = computeMonthlyFundingPlan({
      remainingShortfallNpr: 731_562,
      plannedMonthlyContributionNpr: 50_000,
    });
    assert.equal(plan.estimatedMonthsRemaining, 15);

    const deadline = computeDeadlineFundingPlan({
      remainingShortfallNpr: 731_562,
      deadlineMonths: 12,
    });
    assert.equal(deadline.requiredMonthlyContributionNpr, 60_963.5);
  });

  it("TEST K simulator", () => {
    const result = runEmergencySimulation({
      currentReserveNpr: 120_000,
      simulatedMonthlyBudgetNpr: 100_000,
      oneTimeEmergencyCostNpr: 20_000,
    });
    assert.equal(result.availableSimulatedReserveNpr, 100_000);
    assert.equal(result.simulatedSafetyRunwayMonths, 1);
    assert.equal(result.approximateProtectionDays, 30);
  });

  it("TEST L fully funded", () => {
    const core = computeEmergencyFundCore({
      monthlyProtectionBasisNpr: 100_000,
      protectionMonths: 6,
      designatedReserveNpr: 700_000,
    });
    assert.equal(core.emergencyFundTargetNpr, 600_000);
    approx(core.fundingProgressPct ?? 0, 116.666, 0.01);
    assert.equal(core.visualFundingProgressPct, 100);
    assert.equal(core.remainingShortfallNpr, 0);
    assert.equal(core.excessReserveNpr, 100_000);
  });

  it("TEST M no budget", () => {
    const breakdown = normalizeBudgetForEmergencyFund([]);
    assert.equal(breakdown.hasBudgetData, false);
    const plan = computeEmergencyFundPlan(
      { ...defaultCashflowState(), emergencyCashReserve: 50_000 },
      { monthlyProtectionBasisNpr: null },
    );
    assert.equal(plan.hasSufficientData, false);
    assert.equal(plan.progressPct, null);
  });
});
