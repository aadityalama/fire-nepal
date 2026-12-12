/**
 * Insurance Family Profile — canonical dependents + protection assumptions
 * for Insurance Engine V2. Independent of Nepal Return Planner.
 */

import { INSURANCE_MODULE_SYNC_EVENT } from "@/lib/cashflow/live-sync-events";

export const INSURANCE_FAMILY_PROFILE_STORAGE_KEY = "fire-nepal-insurance-family-profile-v1";

export type InsuranceFamilyProfile = {
  version: 1;
  /** User has explicitly saved/confirmed this profile at least once. */
  confirmed: boolean;
  dependentAdults: number;
  dependentChildren: number;
  otherDependents: number;
  /** Years of essential spending to replace for life cover. */
  protectionYears: number | null;
  /** Confirmed remaining household income (NPR / month) after insured event. */
  confirmedSurvivorIncomeMonthlyNpr: number | null;
  /** Critical-illness recovery period (months). */
  recoveryMonths: number | null;
  /** Disability / inability-to-work period (months). */
  disabilityMonths: number | null;
  /**
   * Estimated uncovered medical / treatment cost (NPR, one-time shock).
   * Required for Health and CI assessments.
   */
  uncoveredTreatmentCostNpr: number | null;
  /** Estimated annual private medical need (NPR / year) for health sizing. */
  estimatedAnnualMedicalNeedNpr: number | null;
  /** Confirmed employer / public / other benefits during disability (NPR / month). */
  disabilityBenefitMonthlyNpr: number | null;
  /**
   * Confirmed NON-policy CI / medical benefits already payable (NPR lump sum) —
   * employer, public scheme, or other cover not already stored as an insurance policy.
   * Policy CI cover is counted separately from policy records (never deduct twice).
   */
  confirmedCriticalBenefitsNpr: number | null;
  /** User-selected monthly insurance budget (NPR) — affordability only. */
  insuranceBudgetMonthlyNpr: number | null;
  /**
   * Budget Planner record ids the user confirms would continue if the insured
   * dies or cannot work. Empty + confirmedContinuingExpenses=false → incomplete.
   */
  continuingExpenseRecordIds: string[];
  /** Explicit confirmation that continuing-expense selection was reviewed. */
  confirmedContinuingExpenses: boolean;
  updatedAt: string;
};

export function defaultInsuranceFamilyProfile(): InsuranceFamilyProfile {
  return {
    version: 1,
    confirmed: false,
    dependentAdults: 0,
    dependentChildren: 0,
    otherDependents: 0,
    protectionYears: null,
    confirmedSurvivorIncomeMonthlyNpr: null,
    recoveryMonths: null,
    disabilityMonths: null,
    uncoveredTreatmentCostNpr: null,
    estimatedAnnualMedicalNeedNpr: null,
    disabilityBenefitMonthlyNpr: null,
    confirmedCriticalBenefitsNpr: null,
    insuranceBudgetMonthlyNpr: null,
    continuingExpenseRecordIds: [],
    confirmedContinuingExpenses: false,
    updatedAt: new Date(0).toISOString(),
  };
}

function nonNegInt(n: unknown, max = 30): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.round(n)));
}

function optionalNonNeg(n: unknown): number | null {
  if (n === null || n === undefined || n === "") return null;
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v) || v < 0) return null;
  return v;
}

export function sanitizeInsuranceFamilyProfile(raw: unknown): InsuranceFamilyProfile {
  const base = defaultInsuranceFamilyProfile();
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Partial<InsuranceFamilyProfile>;
  return {
    version: 1,
    confirmed: Boolean(o.confirmed),
    dependentAdults: nonNegInt(o.dependentAdults),
    dependentChildren: nonNegInt(o.dependentChildren),
    otherDependents: nonNegInt(o.otherDependents),
    protectionYears: optionalNonNeg(o.protectionYears),
    confirmedSurvivorIncomeMonthlyNpr: optionalNonNeg(o.confirmedSurvivorIncomeMonthlyNpr),
    recoveryMonths: optionalNonNeg(o.recoveryMonths),
    disabilityMonths: optionalNonNeg(o.disabilityMonths),
    uncoveredTreatmentCostNpr: optionalNonNeg(o.uncoveredTreatmentCostNpr),
    estimatedAnnualMedicalNeedNpr: optionalNonNeg(o.estimatedAnnualMedicalNeedNpr),
    disabilityBenefitMonthlyNpr: optionalNonNeg(o.disabilityBenefitMonthlyNpr),
    confirmedCriticalBenefitsNpr: optionalNonNeg(o.confirmedCriticalBenefitsNpr),
    insuranceBudgetMonthlyNpr: optionalNonNeg(o.insuranceBudgetMonthlyNpr),
    continuingExpenseRecordIds: Array.isArray(o.continuingExpenseRecordIds)
      ? o.continuingExpenseRecordIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [],
    confirmedContinuingExpenses: Boolean(o.confirmedContinuingExpenses),
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : base.updatedAt,
  };
}

export function insuranceFamilyProfileStorageKey(userId?: string | null): string {
  if (userId) return `${INSURANCE_FAMILY_PROFILE_STORAGE_KEY}:user:${userId}`;
  return INSURANCE_FAMILY_PROFILE_STORAGE_KEY;
}

export function loadInsuranceFamilyProfile(userId?: string | null): InsuranceFamilyProfile {
  if (typeof window === "undefined") return defaultInsuranceFamilyProfile();
  try {
    const raw = window.localStorage.getItem(insuranceFamilyProfileStorageKey(userId));
    if (!raw) return defaultInsuranceFamilyProfile();
    return sanitizeInsuranceFamilyProfile(JSON.parse(raw));
  } catch {
    return defaultInsuranceFamilyProfile();
  }
}

export function saveInsuranceFamilyProfileLocal(
  profile: InsuranceFamilyProfile,
  userId?: string | null,
  options?: { emitSync?: boolean },
): InsuranceFamilyProfile {
  const next = sanitizeInsuranceFamilyProfile({
    ...profile,
    updatedAt: typeof profile.updatedAt === "string" ? profile.updatedAt : new Date().toISOString(),
  });
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(insuranceFamilyProfileStorageKey(userId), JSON.stringify(next));
      if (options?.emitSync !== false) {
        window.dispatchEvent(new Event(INSURANCE_MODULE_SYNC_EVENT));
      }
    } catch {
      /* ignore quota */
    }
  }
  return next;
}

/** @deprecated Prefer cloud-backed save via useInsuranceEngineV2Inputs.saveFamily */
export function saveInsuranceFamilyProfile(
  profile: InsuranceFamilyProfile,
  userId?: string | null,
): InsuranceFamilyProfile {
  return saveInsuranceFamilyProfileLocal(
    {
      ...profile,
      confirmed: true,
      updatedAt: new Date().toISOString(),
    },
    userId,
  );
}

export function clearInsuranceFamilyProfileLocal(userId?: string | null): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(insuranceFamilyProfileStorageKey(userId));
  } catch {
    /* ignore */
  }
}

export function totalDependents(profile: InsuranceFamilyProfile): number {
  return profile.dependentAdults + profile.dependentChildren + profile.otherDependents;
}
