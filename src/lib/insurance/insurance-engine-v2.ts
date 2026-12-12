/**
 * FIRE Nepal Insurance Recommendation Engine V2 — simplified, deterministic.
 *
 * Primary inputs: Cashflow Income · Budget Planner · Insurance Family Profile.
 * Policies used only for current cover, gaps, premiums, and adequacy.
 *
 * Labels are simplified financial planning estimates — not insurer quotes or advice.
 */

import type { StableIncomeBasis } from "@/lib/insurance/insurance-income-basis";
import type { InsuranceBudgetBasis } from "@/lib/insurance/insurance-budget-basis";
import {
  totalDependents,
  type InsuranceFamilyProfile,
} from "@/lib/insurance/insurance-family-profile";
import type { InsurancePolicy } from "@/lib/insurance/insurance-types";
import {
  monthlyPremiumNpr,
  sumCoverageByType,
} from "@/lib/insurance/insurance-utils";

export type PillarId = "life" | "health" | "critical_illness" | "disability";

export type PillarAssessment = {
  id: PillarId;
  label: string;
  applicable: boolean;
  incomplete: boolean;
  incompleteReasons: string[];
  requiredNpr: number | null;
  existingNpr: number;
  gapNpr: number | null;
  fillPct: number | null;
  baseWeight: number;
  effectiveWeight: number;
  weightedScorePts: number | null;
  formulaSummary: string;
};

export type PremiumAffordability = {
  currentMonthlyRecurringNpr: number;
  currentAnnualRecurringNpr: number;
  oneTimePremiumsNpr: number;
  premiumToIncomeRatioPct: number | null;
  userInsuranceBudgetMonthlyNpr: number | null;
  availableAdditionalBudgetMonthlyNpr: number | null;
  stableIncomeMonthlyNpr: number | null;
  note: string;
};

export type InsuranceRecommendationV2 = {
  assessmentIncomplete: boolean;
  incompleteReasons: string[];
  disclaimer: string;
  protectionScorePct: number | null;
  protectionBadge: "Excellent" | "Strong" | "Needs attention" | "Underprotected" | "Assessment Incomplete";
  riskLevel: "low" | "moderate" | "high" | "critical" | "unknown";
  pillars: PillarAssessment[];
  lifeNeedNpr: number | null;
  lifeGapNpr: number | null;
  healthNeedNpr: number | null;
  healthGapNpr: number | null;
  criticalNeedNpr: number | null;
  criticalGapNpr: number | null;
  disabilityNeedNpr: number | null;
  disabilityGapNpr: number | null;
  affordability: PremiumAffordability;
  income: StableIncomeBasis;
  budget: InsuranceBudgetBasis;
  family: {
    confirmed: boolean;
    dependentAdults: number;
    dependentChildren: number;
    otherDependents: number;
    totalDependents: number;
    protectionYears: number | null;
  };
  breakdown: string[];
  basedOn: Array<{ label: string; value: string; detail: string }>;
};

const BASE_WEIGHTS: Record<PillarId, number> = {
  life: 0.4,
  health: 0.25,
  critical_illness: 0.15,
  disability: 0.2,
};

const DISCLAIMER =
  "Simplified financial planning estimates based on your Cashflow Income, Budget Planner, and Insurance Family Profile. Not comprehensive insurance advice or an insurer quote.";

function finiteNonNeg(n: number | null | undefined): number {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return 0;
  return n;
}

function activePolicies(policies: InsurancePolicy[]): InsurancePolicy[] {
  return policies.filter((p) => p.status !== "expired" && p.status !== "lapsed");
}

export function sumRecurringMonthlyPremiums(policies: InsurancePolicy[]): {
  monthlyRecurringNpr: number;
  annualRecurringNpr: number;
  oneTimeNpr: number;
} {
  let monthlyRecurringNpr = 0;
  let oneTimeNpr = 0;
  for (const policy of activePolicies(policies)) {
    if (policy.paymentFrequency === "one_time") {
      oneTimeNpr += Math.max(0, policy.premiumNpr);
      continue;
    }
    monthlyRecurringNpr += monthlyPremiumNpr(policy.premiumNpr, policy.paymentFrequency);
  }
  return {
    monthlyRecurringNpr: Math.round(monthlyRecurringNpr),
    annualRecurringNpr: Math.round(monthlyRecurringNpr * 12),
    oneTimeNpr: Math.round(oneTimeNpr),
  };
}

function lifeRequired(
  continuingMonthly: number,
  protectionYears: number,
  survivorMonthly: number,
): number {
  const gross = continuingMonthly * 12 * protectionYears;
  const survivorOffset = Math.max(0, survivorMonthly) * 12 * protectionYears;
  return Math.max(0, Math.round(gross - survivorOffset));
}

function buildPillar(args: {
  id: PillarId;
  label: string;
  applicable: boolean;
  incomplete: boolean;
  incompleteReasons: string[];
  requiredNpr: number | null;
  existingNpr: number;
  formulaSummary: string;
}): Omit<PillarAssessment, "effectiveWeight" | "weightedScorePts"> {
  const gapNpr =
    args.incomplete || args.requiredNpr == null
      ? null
      : Math.max(0, Math.round(args.requiredNpr - args.existingNpr));
  const fillPct =
    args.incomplete || args.requiredNpr == null || args.requiredNpr <= 0
      ? args.requiredNpr != null && args.requiredNpr <= 0 && !args.incomplete
        ? 100
        : null
      : Math.min(100, Math.round((args.existingNpr / args.requiredNpr) * 100));

  return {
    id: args.id,
    label: args.label,
    applicable: args.applicable,
    incomplete: args.incomplete,
    incompleteReasons: args.incompleteReasons,
    requiredNpr: args.requiredNpr,
    existingNpr: args.existingNpr,
    gapNpr,
    fillPct,
    baseWeight: BASE_WEIGHTS[args.id],
    formulaSummary: args.formulaSummary,
  };
}

export function computeInsuranceRecommendationV2(args: {
  policies: InsurancePolicy[];
  income: StableIncomeBasis;
  budget: InsuranceBudgetBasis;
  family: InsuranceFamilyProfile;
}): InsuranceRecommendationV2 {
  const { policies, income, budget, family } = args;
  const deps = totalDependents(family);
  const existingLife = sumCoverageByType(policies, "life");
  const existingHealth = sumCoverageByType(policies, "health");
  const existingCi = sumCoverageByType(policies, "critical_illness");
  // No dedicated disability policy type yet — treat as 0 existing product cover.
  const existingDisability = 0;

  // Auto essential spend from Budget Planner — advanced continuing overrides optional.
  const spendMonthly =
    budget.continuingMonthlyNpr != null && budget.continuingMonthlyNpr > 0
      ? budget.continuingMonthlyNpr
      : budget.essentialMonthlyNpr != null && budget.essentialMonthlyNpr > 0
        ? budget.essentialMonthlyNpr
        : null;

  const incompleteCore: string[] = [];
  if (!family.confirmed) {
    incompleteCore.push("Save Family Profile (dependents + protection years).");
  }
  if (!budget.hasBudgetData || spendMonthly == null) {
    incompleteCore.push("Add essential living expenses in Budget Planner.");
  }

  // --- Life (core — calculated as soon as family essentials + budget spend exist) ---
  const lifeReasons: string[] = [];
  let lifeIncomplete = false;
  if (!family.confirmed) {
    lifeIncomplete = true;
    lifeReasons.push("Family profile not confirmed — missing dependents is not treated as zero.");
  }
  if (family.protectionYears == null || family.protectionYears <= 0) {
    lifeIncomplete = true;
    lifeReasons.push("Set required financial protection duration (years).");
  }
  if (spendMonthly == null) {
    lifeIncomplete = true;
    lifeReasons.push("Add essential monthly expenses in Budget Planner.");
  }
  const lifeNeed =
    !lifeIncomplete && family.protectionYears != null && spendMonthly != null
      ? lifeRequired(
          spendMonthly,
          family.protectionYears,
          family.confirmedSurvivorIncomeMonthlyNpr ?? 0,
        )
      : null;

  const lifePillar = buildPillar({
    id: "life",
    label: "Life",
    applicable: true,
    incomplete: lifeIncomplete,
    incompleteReasons: lifeReasons,
    requiredNpr: lifeNeed,
    existingNpr: existingLife,
    formulaSummary:
      "Essential monthly family spending × 12 × protection years − confirmed survivor income × 12 × years",
  });

  // --- Health (advanced — incomplete does NOT block Life or overall score) ---
  const healthReasons: string[] = [];
  let healthIncomplete = false;
  if (family.estimatedAnnualMedicalNeedNpr == null) {
    healthIncomplete = true;
    healthReasons.push("Add annual medical need in Advanced Settings (Assessment Needed).");
  }
  const healthNeed =
    !healthIncomplete && family.estimatedAnnualMedicalNeedNpr != null
      ? Math.round(family.estimatedAnnualMedicalNeedNpr)
      : null;

  const healthPillar = buildPillar({
    id: "health",
    label: "Health",
    applicable: true,
    incomplete: healthIncomplete,
    incompleteReasons: healthReasons,
    requiredNpr: healthNeed,
    existingNpr: existingHealth,
    formulaSummary:
      "Confirmed annual private medical need (family size shown for context) − existing health cover",
  });

  // --- Critical illness (advanced) ---
  const ciReasons: string[] = [];
  let ciIncomplete = false;
  if (family.recoveryMonths == null || family.recoveryMonths <= 0) {
    ciIncomplete = true;
    ciReasons.push("Set CI recovery months in Advanced Settings (Assessment Needed).");
  }
  if (spendMonthly == null) {
    ciIncomplete = true;
    ciReasons.push("Add essential monthly expenses in Budget Planner.");
  }
  if (family.uncoveredTreatmentCostNpr == null) {
    ciIncomplete = true;
    ciReasons.push("Enter uncovered treatment cost in Advanced Settings (Assessment Needed).");
  }
  const confirmedNonPolicyCiBenefits = finiteNonNeg(family.confirmedCriticalBenefitsNpr);
  const eligibleCiCover = existingCi + confirmedNonPolicyCiBenefits;
  const ciNeed =
    !ciIncomplete &&
    family.recoveryMonths != null &&
    spendMonthly != null &&
    family.uncoveredTreatmentCostNpr != null
      ? Math.max(
          0,
          Math.round(spendMonthly * family.recoveryMonths + family.uncoveredTreatmentCostNpr),
        )
      : null;

  const ciPillar = buildPillar({
    id: "critical_illness",
    label: "Critical illness",
    applicable: true,
    incomplete: ciIncomplete,
    incompleteReasons: ciReasons,
    requiredNpr: ciNeed,
    existingNpr: eligibleCiCover,
    formulaSummary:
      "Gross: essential spending × recovery months + uncovered treatment. Eligible: existing CI cover + confirmed non-policy benefits (deducted once).",
  });

  // --- Disability (advanced) ---
  const disReasons: string[] = [];
  let disIncomplete = false;
  if (family.disabilityMonths == null || family.disabilityMonths <= 0) {
    disIncomplete = true;
    disReasons.push("Set disability months in Advanced Settings (Assessment Needed).");
  }
  if (spendMonthly == null) {
    disIncomplete = true;
    disReasons.push("Add essential monthly expenses in Budget Planner.");
  }
  const disabilityBenefitMonthly = finiteNonNeg(family.disabilityBenefitMonthlyNpr);
  const eligibleDisabilityCover =
    !disIncomplete && family.disabilityMonths != null
      ? Math.round(disabilityBenefitMonthly * family.disabilityMonths) + existingDisability
      : existingDisability;
  const disabilityNeed =
    !disIncomplete && family.disabilityMonths != null && spendMonthly != null
      ? Math.max(0, Math.round(spendMonthly * family.disabilityMonths))
      : null;

  const disabilityPillar = buildPillar({
    id: "disability",
    label: "Disability",
    applicable: true,
    incomplete: disIncomplete,
    incompleteReasons: disReasons,
    requiredNpr: disabilityNeed,
    existingNpr: eligibleDisabilityCover,
    formulaSummary:
      "Gross: essential monthly × disability months. Eligible: confirmed disability benefits × months (deducted once).",
  });

  const rawPillars = [lifePillar, healthPillar, ciPillar, disabilityPillar];

  // Redistribute weights across complete pillars only — incomplete advanced pillars do not block score.
  const scoreable = rawPillars.filter((p) => p.applicable && !p.incomplete && p.fillPct != null);
  const weightSum = scoreable.reduce((s, p) => s + p.baseWeight, 0);
  const pillars: PillarAssessment[] = rawPillars.map((p) => {
    const effectiveWeight =
      p.applicable && !p.incomplete && p.fillPct != null && weightSum > 0
        ? p.baseWeight / weightSum
        : 0;
    const weightedScorePts =
      p.fillPct != null && effectiveWeight > 0 ? (p.fillPct / 100) * effectiveWeight * 100 : null;
    return { ...p, effectiveWeight, weightedScorePts };
  });

  // Overall score once Life (core) is calculable; advanced pillars optional.
  const coreReady = !lifeIncomplete && lifePillar.fillPct != null;
  const protectionScorePct = coreReady
    ? Math.round(pillars.reduce((s, p) => s + (p.weightedScorePts ?? 0), 0))
    : null;

  const protectionBadge =
    protectionScorePct == null
      ? "Assessment Incomplete"
      : protectionScorePct >= 88
        ? "Excellent"
        : protectionScorePct >= 72
          ? "Strong"
          : protectionScorePct >= 50
            ? "Needs attention"
            : "Underprotected";

  const largestGap = Math.max(
    lifePillar.gapNpr ?? 0,
    healthPillar.gapNpr ?? 0,
    ciPillar.gapNpr ?? 0,
    disabilityPillar.gapNpr ?? 0,
  );
  const riskLevel =
    protectionScorePct == null
      ? "unknown"
      : protectionScorePct < 40 || largestGap > 8_000_000
        ? "critical"
        : protectionScorePct < 55 || largestGap > 4_000_000
          ? "high"
          : protectionScorePct < 75
            ? "moderate"
            : "low";

  const premiums = sumRecurringMonthlyPremiums(policies);
  const stableIncome = income.stableAverageMonthlyNpr;
  const premiumToIncomeRatioPct =
    stableIncome != null && stableIncome > 0
      ? Math.round((premiums.monthlyRecurringNpr / stableIncome) * 1000) / 10
      : null;
  const userBudget = family.insuranceBudgetMonthlyNpr;
  const availableAdditional =
    userBudget != null ? Math.max(0, Math.round(userBudget - premiums.monthlyRecurringNpr)) : null;

  const affordability: PremiumAffordability = {
    currentMonthlyRecurringNpr: premiums.monthlyRecurringNpr,
    currentAnnualRecurringNpr: premiums.annualRecurringNpr,
    oneTimePremiumsNpr: premiums.oneTimeNpr,
    premiumToIncomeRatioPct,
    userInsuranceBudgetMonthlyNpr: userBudget,
    availableAdditionalBudgetMonthlyNpr: availableAdditional,
    stableIncomeMonthlyNpr: stableIncome,
    note: "Affordability figures are planning estimates — not recommended insurer premiums or quotes.",
  };

  const incompleteReasons = [
    ...incompleteCore,
    ...pillars.flatMap((p) => p.incompleteReasons.map((r) => `${p.label}: ${r}`)),
  ];

  const breakdown: string[] = [
    `Income: ${income.sourceLabel} · ${income.reportingPeriodLabel}`,
    `Stable avg monthly (bonuses excluded): ${
      stableIncome == null ? "unavailable" : `NPR ${stableIncome.toLocaleString("en-NP")}`
    } · recorded months ${income.monthsWithRecords}/12 · missing ${income.missingMonths}`,
    `Budget: ${budget.sourceLabel}`,
    `Essential monthly used: ${
      spendMonthly == null ? "unavailable" : `NPR ${spendMonthly.toLocaleString("en-NP")}`
    }`,
    `Family: adults ${family.dependentAdults}, children ${family.dependentChildren}, other ${family.otherDependents} (total ${deps}) · profile confirmed=${family.confirmed}`,
    `Life: ${lifePillar.formulaSummary}`,
    `Health: ${healthPillar.formulaSummary}`,
    `Critical illness: ${ciPillar.formulaSummary}`,
    `Disability: ${disabilityPillar.formulaSummary}`,
    `Score: overall shown when Life is ready; incomplete advanced pillars show Assessment Needed only`,
    DISCLAIMER,
  ];

  const basedOn = [
    {
      label: "Cashflow Income",
      value:
        stableIncome == null
          ? "No trailing income records"
          : `NPR ${stableIncome.toLocaleString("en-NP")}/mo avg`,
      detail: `${income.reportingPeriodLabel} · ${income.monthsWithRecords} recorded months · bonuses excluded`,
    },
    {
      label: "Budget Planner",
      value:
        spendMonthly == null
          ? "No essential budget"
          : `NPR ${spendMonthly.toLocaleString("en-NP")}/mo essential`,
      detail: "Auto-fetched normalized essentials (investments / premiums excluded)",
    },
    {
      label: "Family & Dependents",
      value: family.confirmed
        ? `${deps} dependent${deps === 1 ? "" : "s"} · ${family.protectionYears ?? "—"} yr protection`
        : "Profile not confirmed",
      detail: "Insurance Family Profile (not Nepal Return Planner)",
    },
  ];

  return {
    // Core incomplete only when Life cannot be calculated — advanced pillars do not blank the dashboard.
    assessmentIncomplete: lifeIncomplete || incompleteCore.length > 0,
    incompleteReasons: Array.from(new Set(incompleteReasons)),
    disclaimer: DISCLAIMER,
    protectionScorePct,
    protectionBadge,
    riskLevel,
    pillars,
    lifeNeedNpr: lifePillar.requiredNpr,
    lifeGapNpr: lifePillar.gapNpr,
    healthNeedNpr: healthPillar.requiredNpr,
    healthGapNpr: healthPillar.gapNpr,
    criticalNeedNpr: ciPillar.requiredNpr,
    criticalGapNpr: ciPillar.gapNpr,
    disabilityNeedNpr: disabilityPillar.requiredNpr,
    disabilityGapNpr: disabilityPillar.gapNpr,
    affordability,
    income,
    budget,
    family: {
      confirmed: family.confirmed,
      dependentAdults: family.dependentAdults,
      dependentChildren: family.dependentChildren,
      otherDependents: family.otherDependents,
      totalDependents: deps,
      protectionYears: family.protectionYears,
    },
    breakdown,
    basedOn,
  };
}
