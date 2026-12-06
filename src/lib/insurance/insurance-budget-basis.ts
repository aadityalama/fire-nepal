/**
 * Budget Planner basis for Insurance Engine V2.
 * Reuses Emergency Fund normalization (exact yearly/12, no investment/EF contribution
 * double-count) without mutating Budget Planner records.
 */

import type { BudgetRecord } from "@/lib/budget/types";
import {
  defaultEssentialRecordIds,
  normalizeBudgetForEmergencyFund,
  resolveMonthlyProtectionBasis,
} from "@/lib/emergency-fund/budget-integration";
import { normalizeEmergencyFinanceCategory } from "@/lib/emergency-fund/category-utils";
import type { YearlyAllocationDecision } from "@/lib/emergency-fund/types";
import type { InsuranceFamilyProfile } from "@/lib/insurance/insurance-family-profile";

/**
 * Categories excluded from insurance continuing essentials:
 * - Investment / Savings / Emergency: capital transfers (not consumption)
 * - Insurance: premiums are counted only in affordability via policy records —
 *   never again inside continuing spend (avoids double-counting premiums)
 */
function isNonConsumptionCategory(category: string): boolean {
  const id = normalizeEmergencyFinanceCategory(category);
  return id === "Investment" || id === "Savings" || id === "Emergency" || id === "Insurance";
}

export type InsuranceBudgetLine = {
  id: string;
  name: string;
  category: string;
  period: "Monthly" | "Yearly";
  monthlyEquivalentNpr: number;
  suggestedEssential: boolean;
  selectedForContinuing: boolean;
};

export type InsuranceBudgetBasis = {
  hasBudgetData: boolean;
  /** Normalized monthly essential consumption (excludes investment/savings/EF contributions). */
  essentialMonthlyNpr: number | null;
  /** Full protection-eligible normalized monthly budget. */
  fullNormalizedMonthlyNpr: number | null;
  /** Amount used for life/disability/CI spend replacement. */
  continuingMonthlyNpr: number | null;
  continuingConfirmed: boolean;
  lines: InsuranceBudgetLine[];
  sourceLabel: string;
};

export function computeInsuranceBudgetBasis(
  records: readonly BudgetRecord[],
  profile: InsuranceFamilyProfile,
  yearlyAllocationDecisions: Record<string, YearlyAllocationDecision> = {},
): InsuranceBudgetBasis {
  const breakdown = normalizeBudgetForEmergencyFund(records, { yearlyAllocationDecisions });
  if (!breakdown.hasBudgetData) {
    return {
      hasBudgetData: false,
      essentialMonthlyNpr: null,
      fullNormalizedMonthlyNpr: null,
      continuingMonthlyNpr: null,
      continuingConfirmed: false,
      lines: [],
      sourceLabel: "Budget Planner · no records",
    };
  }

  const eligibleAll = breakdown.protectionEligibleLines ?? breakdown.includedLines;
  const eligible = eligibleAll.filter((line) => !isNonConsumptionCategory(line.category));

  const defaultIds = defaultEssentialRecordIds(breakdown).filter((id) =>
    eligible.some((line) => line.id === id),
  );
  const essentialIds =
    profile.continuingExpenseRecordIds.length > 0
      ? profile.continuingExpenseRecordIds.filter((id) => eligible.some((line) => line.id === id))
      : defaultIds;

  const essential = resolveMonthlyProtectionBasis(breakdown, "essential_survival", essentialIds);
  const full = resolveMonthlyProtectionBasis(
    breakdown,
    "full_lifestyle",
    [],
    { excludedRecordIds: eligibleAll.filter((l) => isNonConsumptionCategory(l.category)).map((l) => l.id) },
  );

  const selectedSet = new Set(
    profile.confirmedContinuingExpenses && profile.continuingExpenseRecordIds.length > 0
      ? essentialIds
      : essentialIds,
  );

  const lines: InsuranceBudgetLine[] = eligible.map((line) => ({
    id: line.id,
    name: line.name,
    category: line.category,
    period: line.period,
    monthlyEquivalentNpr: line.monthlyEquivalentNpr,
    suggestedEssential: Boolean(line.suggestedEssential),
    selectedForContinuing: selectedSet.has(line.id),
  }));

  const continuingMonthlyNpr = lines
    .filter((l) => l.selectedForContinuing)
    .reduce((s, l) => s + l.monthlyEquivalentNpr, 0);

  // Prefer continuing selection sum; fall back to essential basis if selection empty but defaults exist.
  const essentialMonthly = lines
    .filter((l) => defaultIds.includes(l.id) || l.suggestedEssential)
    .reduce((s, l) => s + l.monthlyEquivalentNpr, 0);

  return {
    hasBudgetData: true,
    essentialMonthlyNpr: Math.round(essential.monthlyProtectionBasisNpr || essentialMonthly),
    fullNormalizedMonthlyNpr: Math.round(full.monthlyProtectionBasisNpr),
    continuingMonthlyNpr: Math.round(continuingMonthlyNpr),
    continuingConfirmed: Boolean(profile.confirmedContinuingExpenses),
    lines,
    sourceLabel:
      "Budget Planner · normalized monthly (investments / savings / EF / insurance premiums excluded)",
  };
}
