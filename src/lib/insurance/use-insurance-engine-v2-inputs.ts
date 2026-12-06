"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { loadCashflowState, defaultCashflowState } from "@/components/cashflow/cashflow-storage";
import { CASHFLOW_EXTERNAL_SYNC_EVENT } from "@/components/cashflow/portfolio-dividend-sync";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import { useCloudDocumentState } from "@/hooks/useCloudDocumentState";
import { fetchBudgetRecords } from "@/lib/budget/budget-api";
import type { BudgetRecord } from "@/lib/budget/types";
import {
  BUDGET_MODULE_SYNC_EVENT,
  EMERGENCY_FUND_MODULE_SYNC_EVENT,
  INSURANCE_MODULE_SYNC_EVENT,
} from "@/lib/cashflow/live-sync-events";
import { FINANCE_CLOUD_CACHE_READY_EVENT } from "@/lib/finance/hydrate-authenticated-finance-cache";
import { loadEmergencyFundSettingsLocal } from "@/lib/emergency-fund/settings";
import {
  computeInsuranceBudgetBasis,
  type InsuranceBudgetBasis,
} from "@/lib/insurance/insurance-budget-basis";
import {
  computeStableIncomeBasis,
  type StableIncomeBasis,
} from "@/lib/insurance/insurance-income-basis";
import {
  clearInsuranceFamilyProfileLocal,
  defaultInsuranceFamilyProfile,
  loadInsuranceFamilyProfile,
  sanitizeInsuranceFamilyProfile,
  saveInsuranceFamilyProfileLocal,
  type InsuranceFamilyProfile,
} from "@/lib/insurance/insurance-family-profile";

export type InsuranceEngineV2Inputs = {
  income: StableIncomeBasis;
  budget: InsuranceBudgetBasis;
  family: InsuranceFamilyProfile;
  budgetRecords: BudgetRecord[];
  tick: number;
  recalculate: () => void;
  /** Persist family profile (Supabase when signed in) and refresh recommendations. */
  saveFamily: (next: InsuranceFamilyProfile) => Promise<InsuranceFamilyProfile>;
  familyHydrated: boolean;
};

/**
 * Live inputs for Insurance Engine V2.
 * Only Cashflow Income, Budget Planner, and Insurance Family Profile.
 * Does not read Nepal Return Planner, FIRE progress, Portfolio, or SSF.
 */
export function useInsuranceEngineV2Inputs(): InsuranceEngineV2Inputs {
  const { user } = useProductAuth();
  const uid = user?.id;
  const [tick, setTick] = useState(0);
  const [budgetRecords, setBudgetRecords] = useState<BudgetRecord[]>([]);

  const {
    state: family,
    setState: setFamily,
    hydrated: familyHydrated,
    persistNow,
  } = useCloudDocumentState<InsuranceFamilyProfile>({
    moduleKey: "insurance_family",
    getDefault: defaultInsuranceFamilyProfile,
    sanitize: sanitizeInsuranceFamilyProfile,
    loadLocal: () => loadInsuranceFamilyProfile(uid),
    saveLocal: (next) => {
      saveInsuranceFamilyProfileLocal(next, uid, { emitSync: false });
    },
    clearLocal: () => clearInsuranceFamilyProfileLocal(uid),
    saveDebounceMs: 500,
  });

  const recalculate = useCallback(() => {
    setTick((n) => n + 1);
  }, []);

  const saveFamily = useCallback(
    async (next: InsuranceFamilyProfile) => {
      const stamped = sanitizeInsuranceFamilyProfile({
        ...next,
        confirmed: true,
        confirmedContinuingExpenses: true,
        updatedAt: new Date().toISOString(),
      });
      setFamily(stamped);
      const saved = await persistNow(stamped);
      setTick((n) => n + 1);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event(INSURANCE_MODULE_SYNC_EVENT));
      }
      return saved;
    },
    [persistNow, setFamily],
  );

  useEffect(() => {
    let cancelled = false;
    void fetchBudgetRecords()
      .then((rows) => {
        if (!cancelled) setBudgetRecords(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (!cancelled) setBudgetRecords([]);
      });
    return () => {
      cancelled = true;
    };
  }, [tick, uid]);

  useEffect(() => {
    const bump = () => recalculate();
    window.addEventListener(BUDGET_MODULE_SYNC_EVENT, bump);
    window.addEventListener(EMERGENCY_FUND_MODULE_SYNC_EVENT, bump);
    window.addEventListener(INSURANCE_MODULE_SYNC_EVENT, bump);
    window.addEventListener(FINANCE_CLOUD_CACHE_READY_EVENT, bump);
    window.addEventListener(CASHFLOW_EXTERNAL_SYNC_EVENT, bump);
    window.addEventListener("storage", bump);
    window.addEventListener("focus", bump);
    document.addEventListener("visibilitychange", bump);
    return () => {
      window.removeEventListener(BUDGET_MODULE_SYNC_EVENT, bump);
      window.removeEventListener(EMERGENCY_FUND_MODULE_SYNC_EVENT, bump);
      window.removeEventListener(INSURANCE_MODULE_SYNC_EVENT, bump);
      window.removeEventListener(FINANCE_CLOUD_CACHE_READY_EVENT, bump);
      window.removeEventListener(CASHFLOW_EXTERNAL_SYNC_EVENT, bump);
      window.removeEventListener("storage", bump);
      window.removeEventListener("focus", bump);
      document.removeEventListener("visibilitychange", bump);
    };
  }, [recalculate]);

  const income = useMemo(() => {
    void tick;
    try {
      return computeStableIncomeBasis(loadCashflowState(uid));
    } catch {
      return computeStableIncomeBasis(defaultCashflowState());
    }
  }, [tick, uid]);

  const budget = useMemo(() => {
    void tick;
    const ef = loadEmergencyFundSettingsLocal(uid);
    return computeInsuranceBudgetBasis(budgetRecords, family, ef.yearlyAllocationDecisions ?? {});
  }, [tick, uid, budgetRecords, family]);

  return {
    income,
    budget,
    family,
    budgetRecords,
    tick,
    recalculate,
    saveFamily,
    familyHydrated,
  };
}
