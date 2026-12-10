"use client";

import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  CalendarClock,
  ChevronDown,
  ExternalLink,
  HeartPulse,
  Home,
  PiggyBank,
  Plus,
  RefreshCw,
  Settings2,
  Shield,
  ShieldCheck,
  Sparkles,
  Target,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { loadCashflowState } from "@/components/cashflow/cashflow-storage";
import { CASHFLOW_EXTERNAL_SYNC_EVENT } from "@/components/cashflow/portfolio-dividend-sync";
import { BackToReturnChecklistBannerSlot } from "@/components/return-to-nepal/BackToReturnChecklistBannerSlot";
import { useHomepageLanguage } from "@/contexts/HomepageLanguageContext";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import { useFireTheme } from "@/contexts/FireThemeContext";
import { fetchBudgetRecords } from "@/lib/budget/budget-api";
import type { BudgetRecord } from "@/lib/budget/types";
import { BUDGET_MODULE_SYNC_EVENT } from "@/lib/cashflow/live-sync-events";
import { patchCashflowState } from "@/lib/cashflow/patch-cashflow-cloud";
import { buildUpcomingAnnualPayments } from "@/lib/emergency-fund/annual-payments";
import {
  budgetPlannerSignature,
  defaultEssentialRecordIds,
  findIneligibleEssentialSelections,
  normalizeBudgetForEmergencyFund,
  plannedEmergencyContributionFromBudget,
  resolveMonthlyProtectionBasis,
} from "@/lib/emergency-fund/budget-integration";
import {
  buildGrowthProjection,
  computeDeadlineFundingPlan,
  computeEmergencyFundCore,
  computeMonthlyFundingPlan,
  computeSafetyMilestones,
  resolveDesignatedReserve,
} from "@/lib/emergency-fund/calculations";
import { getEmergencyFundCopy } from "@/lib/emergency-fund/i18n";
import { buildEmergencyInsights } from "@/lib/emergency-fund/insights";
import {
  formatEmergencyNpr,
  formatEmergencyNprPrecise,
  formatMonthYear,
  formatMonthsLabel,
} from "@/lib/emergency-fund/math";
import {
  buildProtectionPeriodGuidance,
  clearEmergencyFundSettingsLocal,
  createTransactionId,
  defaultEmergencyFundSettings,
  loadEmergencyFundSettingsLocal,
  notifyEmergencyFundModuleSync,
  sanitizeEmergencyFundSettings,
  saveEmergencyFundSettingsLocal,
} from "@/lib/emergency-fund/settings";
import {
  runEmergencySimulation,
  SIMULATOR_SCENARIOS,
  type SimulatorScenarioId,
} from "@/lib/emergency-fund/simulator";
import type {
  EmergencyFundSettingsState,
  EmergencyFundTransaction,
  ProtectionMode,
  YearlyAllocationResolution,
} from "@/lib/emergency-fund/types";
import {
  FUNDING_DEADLINE_OPTIONS,
  PROTECTION_PERIOD_OPTIONS,
} from "@/lib/emergency-fund/types";
import { FINANCE_CLOUD_CACHE_READY_EVENT } from "@/lib/finance/hydrate-authenticated-finance-cache";
import { useCloudDocumentState } from "@/hooks/useCloudDocumentState";
import { fetchInsurancePolicies } from "@/lib/insurance/insurance-api";
import { loadInsuranceWorkspaceState } from "@/lib/insurance/insurance-storage";
import { fetchSavingsWorkspace } from "@/lib/savings/savings-api";
import { loadSavingsWorkspaceState } from "@/lib/savings/savings-storage";
import type { SavingsGoal } from "@/lib/savings/savings-types";

function sanitizeDecimalInput(value: string) {
  const cleaned = value.replace(/,/g, "").replace(/[^\d.]/g, "");
  const dot = cleaned.indexOf(".");
  if (dot === -1) return cleaned;
  return `${cleaned.slice(0, dot + 1)}${cleaned.slice(dot + 1).replace(/\./g, "")}`;
}

function parseAmount(value: string): number {
  const n = Number(value || 0);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

function ProgressRing({
  progress,
  label,
  size = 168,
  stroke = 12,
}: {
  progress: number;
  label: string;
  size?: number;
  stroke?: number;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const capped = Math.max(0, Math.min(100, progress));
  const offset = circumference - (capped / 100) * circumference;
  const gradientId = "ef-ring-premium";
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="drop-shadow-[0_0_24px_rgba(190,242,100,0.18)]" aria-hidden>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#34d399" />
            <stop offset="55%" stopColor="#a3e635" />
            <stop offset="100%" stopColor="#ecfccb" />
          </linearGradient>
          <filter id="ef-ring-glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="2.5" result="coloredBlur" />
            <feMerge>
              <feMergeNode in="coloredBlur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(16, 185, 129, 0.18)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={`url(#${gradientId})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          filter="url(#ef-ring-glow)"
          className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-700"
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 grid place-items-center px-3 text-center">
        <p
          className="font-black tracking-[-0.06em] text-white"
          style={{ fontSize: Math.max(28, size * 0.2) }}
        >
          {label}
        </p>
      </div>
    </div>
  );
}

function SectionShell({
  title,
  children,
  defaultOpen = false,
  badge,
  light = false,
}: {
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
  badge?: string;
  light?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section
      className={`overflow-hidden rounded-[1.75rem] border backdrop-blur-xl ${
        light
          ? "border-emerald-200/80 bg-white/90 text-emerald-950 shadow-sm"
          : "border-emerald-300/15 bg-gradient-to-br from-white/[0.07] via-white/[0.035] to-emerald-400/[0.06] text-white shadow-[0_24px_60px_-40px_rgba(0,0,0,0.75)]"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left sm:px-5"
        aria-expanded={open}
      >
        <span className={`text-base font-black tracking-tight sm:text-lg ${light ? "text-emerald-950" : "text-white"}`}>
          {title}
        </span>
        <span className="flex items-center gap-2">
          {badge ? (
            <span className="rounded-full bg-emerald-400/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-lime-200">
              {badge}
            </span>
          ) : null}
          <ChevronDown
            size={18}
            className={`transition ${open ? "rotate-180" : ""} ${light ? "text-emerald-700/60" : "text-emerald-100/60"}`}
          />
        </span>
      </button>
      {open ? (
        <div className={`border-t px-4 pb-5 pt-4 sm:px-5 ${light ? "border-emerald-100" : "border-white/8"}`}>
          {children}
        </div>
      ) : null}
    </section>
  );
}

export function EmergencyFundDashboard() {
  const { user, loading: authLoading } = useProductAuth();
  const uid = user?.id;
  const { language } = useHomepageLanguage();
  const copy = useMemo(() => getEmergencyFundCopy(language), [language]);
  const { resolvedTheme } = useFireTheme();
  const light = resolvedTheme === "light";
  const reduceMotion = useReducedMotion();

  const {
    state: settings,
    setState: setSettings,
    hydrated: settingsHydrated,
    hydrateError,
    retryHydrate,
  } = useCloudDocumentState<EmergencyFundSettingsState>({
    moduleKey: "emergency_fund",
    getDefault: defaultEmergencyFundSettings,
    sanitize: sanitizeEmergencyFundSettings,
    loadLocal: () => loadEmergencyFundSettingsLocal(uid),
    saveLocal: (next) => saveEmergencyFundSettingsLocal(next, uid),
    clearLocal: () => clearEmergencyFundSettingsLocal(uid),
    saveDebounceMs: 600,
  });

  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [budgetLoading, setBudgetLoading] = useState(true);
  const [cashflowTick, setCashflowTick] = useState(0);
  const [savingsGoals, setSavingsGoals] = useState<SavingsGoal[]>([]);
  const [txAmount, setTxAmount] = useState("");
  const [txNote, setTxNote] = useState("");
  const [txMode, setTxMode] = useState<"contribution" | "withdrawal" | null>(null);
  const [txBusy, setTxBusy] = useState(false);
  const [customMonthsRaw, setCustomMonthsRaw] = useState("");
  const [contributionRaw, setContributionRaw] = useState("");
  const [deadlineMonths, setDeadlineMonths] = useState<number>(12);
  const [simScenario, setSimScenario] = useState<SimulatorScenarioId>("income_interruption");
  const [simMonthlyRaw, setSimMonthlyRaw] = useState("");
  const [simOneTimeRaw, setSimOneTimeRaw] = useState("0");
  const [growthHorizon, setGrowthHorizon] = useState<3 | 6 | 12 | 24>(12);
  const [showGuidance, setShowGuidance] = useState(false);
  const [insurancePayments, setInsurancePayments] = useState<
    Array<{ id: string; name: string; dueDate: string | null; amountNpr: number }>
  >([]);
  const essentialsSeeded = useRef(false);
  const syncMarked = useRef(false);
  const submitGuard = useRef(false);

  const reloadBudgets = useCallback(async () => {
    setBudgetLoading(true);
    setBudgetError(null);
    try {
      if (!uid) {
        setBudgets([]);
        return;
      }
      const rows = await fetchBudgetRecords();
      setBudgets(rows);
    } catch (error) {
      setBudgetError(error instanceof Error ? error.message : "Could not load budgets.");
    } finally {
      setBudgetLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    if (authLoading) return;
    queueMicrotask(() => {
      void reloadBudgets();
    });
  }, [authLoading, reloadBudgets]);

  useEffect(() => {
    const onReady = () => {
      void reloadBudgets();
      setCashflowTick((t) => t + 1);
    };
    const onBudgetSync = () => {
      void reloadBudgets();
    };
    window.addEventListener(FINANCE_CLOUD_CACHE_READY_EVENT, onReady);
    window.addEventListener(CASHFLOW_EXTERNAL_SYNC_EVENT, onReady);
    window.addEventListener(BUDGET_MODULE_SYNC_EVENT, onBudgetSync);
    return () => {
      window.removeEventListener(FINANCE_CLOUD_CACHE_READY_EVENT, onReady);
      window.removeEventListener(CASHFLOW_EXTERNAL_SYNC_EVENT, onReady);
      window.removeEventListener(BUDGET_MODULE_SYNC_EVENT, onBudgetSync);
    };
  }, [reloadBudgets]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (!uid) {
        setSavingsGoals(loadSavingsWorkspaceState().goals);
        const localIns = loadInsuranceWorkspaceState().policies;
        setInsurancePayments(
          localIns.map((p) => ({
            id: p.id,
            name: `${p.provider || p.type} premium`,
            dueDate: p.nextPremiumDate ?? null,
            amountNpr: p.premiumNpr,
          })),
        );
        return;
      }
      void fetchSavingsWorkspace()
        .then((state) => {
          if (!cancelled) setSavingsGoals(state?.goals ?? loadSavingsWorkspaceState().goals);
        })
        .catch(() => {
          if (!cancelled) setSavingsGoals(loadSavingsWorkspaceState().goals);
        });
      void fetchInsurancePolicies()
        .then(({ policies }) => {
          if (cancelled) return;
          setInsurancePayments(
            policies.map((p) => ({
              id: p.id,
              name: `${p.provider || p.type} premium`,
              dueDate: p.nextPremiumDate ?? null,
              amountNpr: p.premiumNpr,
            })),
          );
        })
        .catch(() => {
          if (cancelled) return;
          const localIns = loadInsuranceWorkspaceState().policies;
          setInsurancePayments(
            localIns.map((p) => ({
              id: p.id,
              name: `${p.provider || p.type} premium`,
              dueDate: p.nextPremiumDate ?? null,
              amountNpr: p.premiumNpr,
            })),
          );
        });
    });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  useEffect(() => {
    queueMicrotask(() => {
      if (settings.plannedMonthlyContributionNpr != null) {
        setContributionRaw(String(settings.plannedMonthlyContributionNpr));
      }
      if (settings.deadlineMonths != null) setDeadlineMonths(settings.deadlineMonths);
      if (settings.useCustomProtectionMonths) {
        setCustomMonthsRaw(String(settings.protectionMonths));
      }
    });
  }, [
    settings.plannedMonthlyContributionNpr,
    settings.deadlineMonths,
    settings.useCustomProtectionMonths,
    settings.protectionMonths,
  ]);

  const breakdown = useMemo(
    () =>
      normalizeBudgetForEmergencyFund(budgets, {
        yearlyAllocationDecisions: settings.yearlyAllocationDecisions,
      }),
    [budgets, settings.yearlyAllocationDecisions],
  );

  useEffect(() => {
    if (!settingsHydrated || !breakdown.hasBudgetData || essentialsSeeded.current) return;
    if (settings.essentialRecordIds.length > 0) {
      essentialsSeeded.current = true;
      return;
    }
    const defaults = defaultEssentialRecordIds(breakdown);
    if (defaults.length === 0) return;
    essentialsSeeded.current = true;
    setSettings((prev) => ({ ...prev, essentialRecordIds: defaults }));
  }, [breakdown, settings.essentialRecordIds.length, settingsHydrated, setSettings]);

  const plannerSignature = useMemo(() => budgetPlannerSignature(budgets), [budgets]);

  useEffect(() => {
    if (!settingsHydrated || budgetLoading) return;
    if (!breakdown.hasBudgetData && budgets.length === 0 && !budgetError) return;
    const nowIso = new Date().toISOString();
    const current = breakdown.hasBudgetData ? breakdown.effectiveMonthlyBudgetNpr : null;
    setSettings((prev) => {
      const lastSeen = prev.lastSeenEffectiveMonthlyBudgetNpr;
      const plannerChanged =
        prev.lastSeenBudgetPlannerSignature != null &&
        prev.lastSeenBudgetPlannerSignature !== plannerSignature;
      const effectiveChanged =
        current != null && lastSeen != null && Math.abs(lastSeen - current) >= 1;
      // Only bump sync timestamp on first mark, planner edits, or effective basis changes.
      if (
        syncMarked.current &&
        !plannerChanged &&
        !effectiveChanged &&
        prev.lastSuccessfulSyncAt
      ) {
        return prev;
      }
      syncMarked.current = true;
      return {
        ...prev,
        lastSuccessfulSyncAt: nowIso,
        // Lag previous effective only for real Budget Planner edits.
        // Normalization / selection-only shifts collapse previous → current (no false insight).
        previousEffectiveMonthlyBudgetNpr: plannerChanged
          ? lastSeen
          : effectiveChanged && current != null
            ? current
            : prev.previousEffectiveMonthlyBudgetNpr,
        lastSeenEffectiveMonthlyBudgetNpr:
          current != null ? current : prev.lastSeenEffectiveMonthlyBudgetNpr,
        lastSeenBudgetPlannerSignature: plannerSignature,
      };
    });
  }, [
    budgetError,
    budgetLoading,
    budgets.length,
    breakdown,
    plannerSignature,
    setSettings,
    settingsHydrated,
  ]);

  const protectionResolved = useMemo(
    () =>
      resolveMonthlyProtectionBasis(
        breakdown,
        settings.protectionMode,
        settings.essentialRecordIds,
        { excludedRecordIds: settings.excludedRecordIds },
      ),
    [
      breakdown,
      settings.essentialRecordIds,
      settings.excludedRecordIds,
      settings.protectionMode,
    ],
  );

  const plannedBudgetContribution = useMemo(
    () => plannedEmergencyContributionFromBudget(breakdown),
    [breakdown],
  );

  const inclusionLabel = useCallback(
    (line: {
      inclusion: string;
      needsReview?: boolean;
      classificationSource?: string;
    }) => {
      if (line.inclusion === "emergency_contribution") return copy.inclusionEmergency;
      if (line.inclusion === "already_included") {
        return line.classificationSource === "user_decision"
          ? `${copy.inclusionAlready} · ${copy.inclusionUserDecision}`
          : copy.inclusionAlready;
      }
      if (line.inclusion === "projection_duplicate") {
        return `${copy.inclusionProjection} · ${copy.inclusionAutomatic}`;
      }
      if (line.inclusion === "excluded") return copy.inclusionExcludedUser;
      if (line.inclusion === "included" && line.needsReview) return copy.inclusionProvisional;
      if (line.inclusion === "included" && line.classificationSource === "user_decision") {
        return `${copy.inclusionIncluded} · ${copy.inclusionUserDecision}`;
      }
      if (line.inclusion === "included") return copy.inclusionIncluded;
      return line.inclusion;
    },
    [copy],
  );

  const cashflow = useMemo(() => {
    void cashflowTick;
    return loadCashflowState(uid);
  }, [cashflowTick, uid]);

  const linkedSavingsNpr = useMemo(() => {
    const ids = new Set(settings.linkedSavingsGoalIds);
    return savingsGoals
      .filter((g) => ids.has(g.id) && g.status !== "paused")
      .reduce((sum, g) => sum + Math.max(0, g.savedAmountNpr), 0);
  }, [savingsGoals, settings.linkedSavingsGoalIds]);

  const ledger = useMemo(
    () =>
      resolveDesignatedReserve({
        openingReserveNpr: settings.openingReserveNpr,
        transactions: settings.transactions,
        cashflowEmergencyReserveNpr: cashflow.emergencyCashReserve,
      }),
    [cashflow.emergencyCashReserve, settings.openingReserveNpr, settings.transactions],
  );

  const core = useMemo(() => {
    if (!breakdown.hasBudgetData) return null;
    return computeEmergencyFundCore({
      monthlyProtectionBasisNpr: protectionResolved.monthlyProtectionBasisNpr,
      protectionMonths: settings.protectionMonths,
      designatedReserveNpr: ledger.designatedReserveNpr,
      linkedSavingsNpr,
    });
  }, [
    breakdown.hasBudgetData,
    ledger.designatedReserveNpr,
    linkedSavingsNpr,
    protectionResolved.monthlyProtectionBasisNpr,
    settings.protectionMonths,
  ]);

  const milestones = useMemo(
    () =>
      core
        ? computeSafetyMilestones(core.monthlyProtectionBasisNpr, core.currentEmergencyReserveNpr)
        : [],
    [core],
  );

  const monthlyFunding = useMemo(
    () =>
      core
        ? computeMonthlyFundingPlan({
            remainingShortfallNpr: core.remainingShortfallNpr,
            plannedMonthlyContributionNpr: settings.plannedMonthlyContributionNpr,
          })
        : null,
    [core, settings.plannedMonthlyContributionNpr],
  );

  const deadlineFunding = useMemo(
    () =>
      core
        ? computeDeadlineFundingPlan({
            remainingShortfallNpr: core.remainingShortfallNpr,
            deadlineMonths,
          })
        : null,
    [core, deadlineMonths],
  );

  const upcomingPayments = useMemo(
    () =>
      buildUpcomingAnnualPayments(
        insurancePayments.filter((p) => p.dueDate).map((p) => ({
          id: p.id,
          name: p.name,
          dueDate: p.dueDate,
          amountNpr: p.amountNpr,
        })),
      ),
    [insurancePayments],
  );

  /**
   * previousEffective only lags current after a real Budget Planner edit
   * (normalization/selection-only shifts collapse previous → current in the sync effect).
   */
  const budgetPlannerChanged = useMemo(() => {
    const previous = settings.previousEffectiveMonthlyBudgetNpr;
    if (previous == null || !Number.isFinite(previous) || previous <= 0) return false;
    if (!breakdown.hasBudgetData) return false;
    return Math.abs(breakdown.effectiveMonthlyBudgetNpr - previous) >= 1;
  }, [
    breakdown.effectiveMonthlyBudgetNpr,
    breakdown.hasBudgetData,
    settings.previousEffectiveMonthlyBudgetNpr,
  ]);

  const ineligibleEssentialSelections = useMemo(
    () => findIneligibleEssentialSelections(breakdown, settings.essentialRecordIds),
    [breakdown, settings.essentialRecordIds],
  );

  const insights = useMemo(
    () =>
      buildEmergencyInsights({
        breakdown,
        core,
        mode: settings.protectionMode,
        milestones,
        fundingPlan: monthlyFunding,
        upcomingPayments,
        previousEffectiveMonthlyBudgetNpr: settings.previousEffectiveMonthlyBudgetNpr,
        budgetPlannerChanged,
      }),
    [
      breakdown,
      budgetPlannerChanged,
      core,
      milestones,
      monthlyFunding,
      settings.protectionMode,
      settings.previousEffectiveMonthlyBudgetNpr,
      upcomingPayments,
    ],
  );

  const growthPoints = useMemo(() => {
    if (!core) return [];
    return buildGrowthProjection({
      openingReserveNpr: ledger.openingReserveNpr,
      transactions: settings.transactions,
      currentReserveNpr: core.currentEmergencyReserveNpr,
      targetNpr: core.emergencyFundTargetNpr,
      plannedMonthlyContributionNpr: settings.plannedMonthlyContributionNpr,
      horizonMonths: growthHorizon,
    });
  }, [
    core,
    growthHorizon,
    ledger.openingReserveNpr,
    settings.plannedMonthlyContributionNpr,
    settings.transactions,
  ]);

  const scenarioMeta = SIMULATOR_SCENARIOS.find((s) => s.id === simScenario) ?? SIMULATOR_SCENARIOS[0]!;
  const simMonthly =
    parseAmount(simMonthlyRaw) ||
    (core ? core.monthlyProtectionBasisNpr * scenarioMeta.expenseMultiplier : 0);
  const simulation = useMemo(
    () =>
      core
        ? runEmergencySimulation({
            currentReserveNpr: core.currentEmergencyReserveNpr,
            simulatedMonthlyBudgetNpr: simMonthly,
            oneTimeEmergencyCostNpr:
              parseAmount(simOneTimeRaw) || scenarioMeta.defaultOneTimeCostNpr,
          })
        : null,
    [core, scenarioMeta.defaultOneTimeCostNpr, simMonthly, simOneTimeRaw],
  );

  const guidanceText = buildProtectionPeriodGuidance(settings.guidance);

  const persistReserve = useCallback(
    async (nextDesignated: number) => {
      setCashflowTick((t) => t + 1);
      await patchCashflowState(uid, (cf) => ({
        ...cf,
        emergencyCashReserve: Math.max(0, Math.round(nextDesignated)),
      }));
      setCashflowTick((t) => t + 1);
    },
    [uid],
  );

  const applyTransaction = useCallback(
    async (type: "contribution" | "withdrawal") => {
      if (submitGuard.current || txBusy) return;
      const amount = parseAmount(txAmount);
      if (amount <= 0) return;
      submitGuard.current = true;
      setTxBusy(true);
      try {
        const tx: EmergencyFundTransaction = {
          id: createTransactionId(),
          type,
          amountNpr: amount,
          date: new Date().toISOString().slice(0, 10),
          note: txNote.trim(),
          createdAt: new Date().toISOString(),
        };
        const opening =
          settings.openingReserveNpr != null
            ? settings.openingReserveNpr
            : ledger.usingLegacyCashflowBalance
              ? ledger.designatedReserveNpr
              : ledger.openingReserveNpr;
        const nextTransactions = [...settings.transactions, tx];
        const nextLedger = resolveDesignatedReserve({
          openingReserveNpr: opening,
          transactions: nextTransactions,
          cashflowEmergencyReserveNpr: cashflow.emergencyCashReserve,
        });
        if (type === "withdrawal" && nextLedger.designatedReserveNpr < 0) return;
        setSettings((prev) => ({
          ...prev,
          openingReserveNpr: opening,
          transactions: nextTransactions,
          lastSuccessfulSyncAt: new Date().toISOString(),
        }));
        await persistReserve(nextLedger.designatedReserveNpr);
        notifyEmergencyFundModuleSync();
        setTxAmount("");
        setTxNote("");
        setTxMode(null);
      } finally {
        submitGuard.current = false;
        setTxBusy(false);
      }
    },
    [
      cashflow.emergencyCashReserve,
      ledger.designatedReserveNpr,
      ledger.openingReserveNpr,
      ledger.usingLegacyCashflowBalance,
      persistReserve,
      setSettings,
      settings.openingReserveNpr,
      settings.transactions,
      txAmount,
      txBusy,
      txNote,
    ],
  );

  const setProtectionMode = (mode: ProtectionMode) => {
    setSettings((prev) => ({ ...prev, protectionMode: mode }));
    notifyEmergencyFundModuleSync();
  };

  const setProtectionMonths = (months: number, custom = false) => {
    setSettings((prev) => ({
      ...prev,
      protectionMonths: Math.max(1, Math.min(60, months)),
      useCustomProtectionMonths: custom,
    }));
    notifyEmergencyFundModuleSync();
  };

  const toggleEssential = (id: string) => {
    setSettings((prev) => {
      const set = new Set(prev.essentialRecordIds);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      return { ...prev, essentialRecordIds: [...set] };
    });
  };

  const resolveYearlyAllocation = (
    yearlyId: string,
    resolution: YearlyAllocationResolution,
    linkedMonthlyRecordId: string | null = null,
  ) => {
    setSettings((prev) => ({
      ...prev,
      yearlyAllocationDecisions: {
        ...prev.yearlyAllocationDecisions,
        [yearlyId]: {
          resolution,
          linkedMonthlyRecordId,
          updatedAt: new Date().toISOString(),
        },
      },
    }));
  };

  /** Reversible reset — removes a persisted yearly allocation decision without touching other settings. */
  const resetYearlyAllocationDecision = (yearlyId: string) => {
    setSettings((prev) => {
      if (!(yearlyId in prev.yearlyAllocationDecisions)) return prev;
      const next = { ...prev.yearlyAllocationDecisions };
      delete next[yearlyId];
      return { ...prev, yearlyAllocationDecisions: next };
    });
  };

  const toggleLinkedGoal = (id: string) => {
    setSettings((prev) => {
      const set = new Set(prev.linkedSavingsGoalIds);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      return { ...prev, linkedSavingsGoalIds: [...set] };
    });
  };

  const hydrated = settingsHydrated && !authLoading && !budgetLoading;
  const showOnboarding = hydrated && !breakdown.hasBudgetData;

  if (!hydrated) {
    return (
      <main className="min-h-screen bg-[#020b08] px-4 pb-24 pt-6 text-white sm:px-6 lg:px-8">
        <div className="mx-auto max-w-xl animate-pulse space-y-4 lg:max-w-6xl">
          <div className="h-11 w-44 rounded-full bg-white/10" />
          <div className="h-72 rounded-[2rem] bg-white/10" />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="h-36 rounded-[1.75rem] bg-white/10" />
            <div className="h-36 rounded-[1.75rem] bg-white/10" />
            <div className="hidden h-36 rounded-[1.75rem] bg-white/10 lg:block" />
            <div className="hidden h-36 rounded-[1.75rem] bg-white/10 lg:block" />
          </div>
          <div className="h-28 rounded-[1.75rem] bg-white/10" />
        </div>
      </main>
    );
  }

  const shell = light
    ? "bg-[#f3faf5] text-emerald-950"
    : "bg-[#020b08] text-white";
  const card = light
    ? "border-emerald-200/80 bg-white/90 text-emerald-950 shadow-sm"
    : "border-emerald-300/15 bg-gradient-to-br from-white/[0.07] via-white/[0.035] to-emerald-400/[0.06] text-white shadow-[0_24px_60px_-40px_rgba(0,0,0,0.75)]";
  const muted = light ? "text-emerald-800/70" : "text-emerald-100/60";
  const softMuted = light ? "text-emerald-700/55" : "text-emerald-100/45";

  return (
    <main
      className={`min-h-screen max-w-[100vw] overflow-x-clip px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-5 sm:px-6 lg:px-8 ${shell}`}
    >
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden>
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(16,185,129,0.16),_transparent_55%)]" />
        <div className="absolute -left-24 top-8 h-80 w-80 rounded-full bg-emerald-500/20 blur-3xl" />
        <div className="absolute -right-20 top-48 h-96 w-96 rounded-full bg-lime-300/12 blur-3xl" />
        <div className="absolute bottom-0 left-1/3 h-64 w-64 rounded-full bg-teal-500/10 blur-3xl" />
      </div>

      <div className="relative mx-auto flex w-full max-w-xl flex-col gap-4 lg:max-w-6xl lg:gap-5">
        <BackToReturnChecklistBannerSlot light={light} className="mb-1" />

        {/* A — Header */}
        <header className="flex items-center justify-between gap-3">
          <Link
            href="/finance"
            className={`inline-flex min-h-[48px] items-center gap-2 rounded-full border px-3.5 text-sm font-black backdrop-blur ${
              light ? "border-emerald-200 bg-white text-emerald-900" : "border-white/10 bg-white/5 text-emerald-50"
            }`}
          >
            <ArrowLeft size={16} />
            <span className="hidden sm:inline">{copy.backToFinance}</span>
            <span className="sm:hidden">Back</span>
          </Link>
          <div className="min-w-0 flex-1 text-center">
            <p className={`text-[11px] font-black uppercase tracking-[0.22em] ${softMuted}`}>
              FIRE Nepal
            </p>
            <h1 className="truncate text-2xl font-black tracking-[-0.05em] sm:text-3xl">{copy.title}</h1>
          </div>
          <button
            type="button"
            onClick={() => setShowGuidance((v) => !v)}
            aria-label={copy.settings}
            className={`grid h-12 w-12 place-items-center rounded-full border ${
              light ? "border-emerald-200 bg-white text-emerald-800" : "border-white/10 bg-white/5 text-emerald-100"
            }`}
          >
            <Settings2 size={18} />
          </button>
        </header>

        <p className={`mx-auto max-w-xl text-center text-sm font-semibold leading-relaxed sm:text-base ${muted}`}>
          {copy.subtitle}
        </p>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-black uppercase tracking-wide ${
              breakdown.hasBudgetData
                ? light
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-emerald-400/15 text-lime-200"
                : "bg-amber-400/15 text-amber-100"
            }`}
          >
            <Sparkles size={12} />
            {breakdown.hasBudgetData
              ? breakdown.isPartialBudget
                ? copy.budgetPartial
                : copy.budgetConnected
              : copy.budgetMissing}
          </span>
          <Link
            href="/budget"
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-black uppercase tracking-wide ${
              light ? "bg-emerald-100 text-emerald-800" : "bg-white/8 text-emerald-100"
            }`}
          >
            {copy.openBudgetPlanner}
            <ExternalLink size={12} />
          </Link>
        </div>

        {(hydrateError || budgetError) && (
          <div className="rounded-2xl border border-amber-300/30 bg-amber-400/10 px-4 py-3 text-sm font-semibold text-amber-50">
            <p>{hydrateError || budgetError || copy.syncError}</p>
            <p className="mt-1 text-xs text-amber-100/70">{copy.cachedData}</p>
            <button
              type="button"
              onClick={() => {
                retryHydrate();
                void reloadBudgets();
              }}
              className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-black"
            >
              <RefreshCw size={12} />
              {copy.retry}
            </button>
          </div>
        )}

        {showOnboarding ? (
          <motion.section
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className={`rounded-[2rem] border p-6 sm:p-7 ${card}`}
          >
            <div className="flex items-start gap-4">
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-[1.25rem] bg-gradient-to-br from-emerald-300/25 to-lime-300/20 text-lime-200">
                <Target size={26} />
              </span>
              <div className="min-w-0">
                <h2 className="text-xl font-black tracking-tight sm:text-2xl">{copy.onboardingTitle}</h2>
                <p className={`mt-2 text-sm font-medium leading-relaxed sm:text-base ${muted}`}>
                  {copy.onboardingBody}
                </p>
                <Link
                  href="/budget"
                  className="mt-5 inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-300 to-lime-300 px-5 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-500/25"
                >
                  <Plus size={16} />
                  {copy.createBudget}
                </Link>
              </div>
            </div>
          </motion.section>
        ) : core ? (
          <>
            {/* B — Hero */}
            <motion.section
              initial={reduceMotion ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="relative overflow-hidden rounded-[2rem] border border-emerald-300/25 bg-gradient-to-br from-[#0a3d2e] via-[#06291f] to-[#020b08] p-5 text-white shadow-[0_40px_100px_-48px_rgba(16,185,129,0.55)] sm:p-7 lg:p-8"
            >
              <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-lime-300/15 blur-3xl" />
              <div className="pointer-events-none absolute -bottom-20 -left-10 h-48 w-48 rounded-full bg-emerald-400/20 blur-3xl" />

              <div className="relative flex flex-col items-center gap-6 sm:flex-row sm:items-center sm:gap-8 lg:justify-start lg:gap-12">
                <div className="origin-center lg:scale-[1.08]">
                  <ProgressRing
                    progress={core.visualFundingProgressPct ?? 0}
                    label={
                      core.fundingProgressPct == null
                        ? "—"
                        : `${core.fundingProgressPct.toFixed(1)}%`
                    }
                    size={176}
                    stroke={14}
                  />
                </div>
                <div className="min-w-0 flex-1 text-center sm:text-left">
                  <p className="text-[11px] font-black uppercase tracking-[0.2em] text-emerald-100/65">
                    {copy.target}
                  </p>
                  <p className="mt-2 break-words text-4xl font-black tabular-nums tracking-[-0.06em] text-white sm:text-5xl lg:whitespace-nowrap lg:break-normal lg:text-[clamp(2.25rem,3.4vw,3.75rem)]">
                    {formatEmergencyNprPrecise(core.emergencyFundTargetNpr)}
                  </p>
                  <p className="mt-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/10 px-3 py-1.5 text-xs font-black uppercase tracking-wide text-lime-100">
                    <ShieldCheck size={13} />
                    {formatMonthsLabel(core.protectionMonths)} {copy.protectionPeriod}
                  </p>
                </div>
              </div>

              {/* Mobile / tablet: keep approved hero metric cards inside the hero */}
              <div className="relative mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:hidden">
                <div className="rounded-2xl border border-white/12 bg-white/[0.08] p-4 backdrop-blur-md">
                  <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/60">
                    {copy.currentReserve}
                  </p>
                  <p className="mt-2 break-words text-2xl font-black tracking-tight text-white sm:text-3xl">
                    {formatEmergencyNpr(core.currentEmergencyReserveNpr)}
                  </p>
                </div>
                <div className="rounded-2xl border border-white/12 bg-white/[0.08] p-4 backdrop-blur-md">
                  <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/60">
                    {core.excessReserveNpr > 0 ? copy.excessReserve : copy.remainingShortfall}
                  </p>
                  <p className="mt-2 break-words text-2xl font-black tracking-tight text-lime-100 sm:text-3xl">
                    {formatEmergencyNpr(
                      core.excessReserveNpr > 0 ? core.excessReserveNpr : core.remainingShortfallNpr,
                    )}
                  </p>
                </div>
              </div>
            </motion.section>

            {/* B2 — Safety metrics (2-col below lg; 4-col desktop) */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
              <motion.section
                initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: reduceMotion ? 0 : 0.02 }}
                className={`relative hidden overflow-hidden rounded-[1.85rem] border p-5 lg:block ${card}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <p className={`min-w-0 text-[11px] font-black uppercase tracking-[0.16em] ${softMuted}`}>
                    {copy.currentReserve}
                  </p>
                  <span
                    className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${
                      light
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-gradient-to-br from-emerald-300/25 to-lime-300/15 text-lime-200"
                    }`}
                  >
                    <PiggyBank size={22} />
                  </span>
                </div>
                <p className="mt-3 whitespace-nowrap text-[clamp(1.2rem,1.55vw,1.85rem)] font-black tabular-nums tracking-[-0.05em] xl:text-[clamp(1.35rem,1.45vw,2.1rem)]">
                  {formatEmergencyNpr(core.currentEmergencyReserveNpr)}
                </p>
              </motion.section>

              <motion.section
                initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: reduceMotion ? 0 : 0.04 }}
                className={`relative hidden overflow-hidden rounded-[1.85rem] border p-5 lg:block ${card}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <p className={`min-w-0 text-[11px] font-black uppercase tracking-[0.16em] ${softMuted}`}>
                    {core.excessReserveNpr > 0 ? copy.excessReserve : copy.remainingShortfall}
                  </p>
                  <span
                    className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${
                      light
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-gradient-to-br from-emerald-300/25 to-lime-300/15 text-lime-200"
                    }`}
                  >
                    <Target size={22} />
                  </span>
                </div>
                <p
                  className={`mt-3 whitespace-nowrap text-[clamp(1.2rem,1.55vw,1.85rem)] font-black tabular-nums tracking-[-0.05em] xl:text-[clamp(1.35rem,1.45vw,2.1rem)] ${
                    light ? "" : "text-lime-100"
                  }`}
                >
                  {formatEmergencyNpr(
                    core.excessReserveNpr > 0
                      ? core.excessReserveNpr
                      : core.remainingShortfallNpr,
                  )}
                </p>
              </motion.section>

              <motion.section
                initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: reduceMotion ? 0 : 0.05 }}
                className={`relative overflow-hidden rounded-[1.85rem] border p-5 ${card}`}
              >
                <div className="flex items-start justify-between gap-3 lg:block">
                  <div className="min-w-0 flex-1 lg:pr-14">
                    <p className={`text-[11px] font-black uppercase tracking-[0.16em] ${softMuted}`}>
                      {copy.safetyRunway}
                    </p>
                    <p className="mt-3 inline-flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-4xl font-black tracking-[-0.05em] sm:text-5xl lg:flex-nowrap lg:whitespace-nowrap lg:text-[clamp(1.75rem,2.1vw,2.75rem)]">
                      <span className="tabular-nums">
                        {core.approximateProtectionDays ?? "—"}
                      </span>
                      {core.approximateProtectionDays != null ? (
                        <span className="text-lg font-black opacity-55 sm:text-xl lg:text-[clamp(0.85rem,1vw,1.15rem)]">
                          {copy.approxDays}
                        </span>
                      ) : null}
                    </p>
                    <p className={`mt-2 text-sm font-bold sm:text-base ${muted}`}>
                      {core.safetyRunwayMonths == null
                        ? "—"
                        : formatMonthsLabel(core.safetyRunwayMonths)}
                    </p>
                  </div>
                  <span
                    className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl lg:absolute lg:right-5 lg:top-5 ${
                      light
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-gradient-to-br from-emerald-300/25 to-lime-300/15 text-lime-200"
                    }`}
                  >
                    <Shield size={22} />
                  </span>
                </div>
              </motion.section>

              <motion.section
                initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: reduceMotion ? 0 : 0.1 }}
                className={`relative overflow-hidden rounded-[1.85rem] border p-5 ${card}`}
              >
                <div className="flex items-start justify-between gap-3 lg:block">
                  <div className="min-w-0 flex-1 lg:pr-14">
                    <p className={`text-[11px] font-black uppercase tracking-[0.16em] ${softMuted}`}>
                      {copy.monthlyBasis}
                    </p>
                    <p className="mt-3 break-words text-3xl font-black tabular-nums tracking-[-0.05em] sm:text-4xl lg:whitespace-nowrap lg:break-normal lg:text-[clamp(1.2rem,1.55vw,1.85rem)] xl:text-[clamp(1.35rem,1.45vw,2.1rem)]">
                      {formatEmergencyNprPrecise(core.monthlyProtectionBasisNpr)}
                    </p>
                    <p
                      className={`mt-2 inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wide ${
                        breakdown.hasBudgetData
                          ? light
                            ? "text-emerald-700"
                            : "text-lime-200"
                          : "text-amber-200"
                      }`}
                    >
                      <Sparkles size={12} />
                      {breakdown.hasBudgetData
                        ? breakdown.isPartialBudget
                          ? copy.budgetPartial
                          : copy.budgetConnected
                        : copy.budgetMissing}
                    </p>
                  </div>
                  <span
                    className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl lg:absolute lg:right-5 lg:top-5 ${
                      light
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-gradient-to-br from-emerald-300/25 to-lime-300/15 text-lime-200"
                    }`}
                  >
                    <Wallet size={22} />
                  </span>
                </div>
              </motion.section>
            </div>

            {/* C — Protection mode */}
            <section className={`w-full rounded-[1.85rem] border p-4 sm:p-5 lg:p-6 ${card}`}>
              <p className={`text-[11px] font-black uppercase tracking-[0.16em] ${softMuted}`}>
                Protection mode
              </p>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:gap-4">
                {(
                  [
                    {
                      mode: "full_lifestyle" as const,
                      label: copy.fullLifestyle,
                      desc: copy.fullLifestyleDesc,
                      icon: Home,
                    },
                    {
                      mode: "essential_survival" as const,
                      label: copy.essentialOnly,
                      desc: copy.essentialOnlyDesc,
                      icon: HeartPulse,
                    },
                  ] as const
                ).map(({ mode, label, desc, icon: Icon }) => {
                  const active = settings.protectionMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setProtectionMode(mode)}
                      className={`rounded-[1.5rem] border p-4 text-left transition active:scale-[0.99] sm:p-5 ${
                        active
                          ? light
                            ? "border-emerald-400 bg-emerald-50 shadow-md shadow-emerald-500/10"
                            : "border-lime-300/45 bg-gradient-to-br from-emerald-400/20 via-white/[0.06] to-lime-300/10 shadow-[0_16px_40px_-28px_rgba(163,230,53,0.55)]"
                          : light
                            ? "border-emerald-100 bg-emerald-50/40 text-emerald-800"
                            : "border-white/10 bg-white/[0.03] text-emerald-100/75"
                      }`}
                    >
                      <span
                        className={`grid h-11 w-11 place-items-center rounded-2xl ${
                          active
                            ? "bg-gradient-to-br from-emerald-300 to-lime-300 text-emerald-950"
                            : light
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-white/8 text-emerald-100"
                        }`}
                      >
                        <Icon size={20} />
                      </span>
                      <p className={`mt-3 text-lg font-black tracking-tight ${active && !light ? "text-lime-50" : ""}`}>
                        {label}
                      </p>
                      <p className={`mt-1.5 text-sm font-medium leading-relaxed ${active ? muted : softMuted}`}>
                        {desc}
                      </p>
                    </button>
                  );
                })}
              </div>
              {settings.protectionMode === "full_lifestyle" ? (
                <p className={`mt-3 text-xs font-semibold leading-relaxed sm:text-sm ${softMuted}`}>
                  {copy.fullLifestyleNote}
                </p>
              ) : (
                <div className="mt-4 space-y-2">
                  {ineligibleEssentialSelections.length > 0 ? (
                    <p className="rounded-xl border border-amber-300/30 bg-amber-400/10 px-3 py-2.5 text-xs font-semibold text-amber-50 sm:text-sm">
                      {copy.ineligibleEssentialWarning}
                      <span className="mt-1 block opacity-80">
                        {ineligibleEssentialSelections.map((l) => l.name).join(", ")}
                      </span>
                    </p>
                  ) : null}
                  <div className="max-h-48 space-y-2 overflow-y-auto">
                    {protectionResolved.selectedLines.concat(protectionResolved.excludedLines).map((line) => {
                      const checked = settings.essentialRecordIds.includes(line.id);
                      return (
                        <label
                          key={line.id}
                          className={`flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-sm font-semibold ${
                            light ? "border-emerald-100" : "border-white/8 bg-white/[0.03]"
                          }`}
                        >
                          <span className="min-w-0 break-words">
                            <input
                              type="checkbox"
                              className="mr-2 align-middle"
                              checked={checked}
                              onChange={() => toggleEssential(line.id)}
                            />
                            {line.name}
                            {line.needsReview ? (
                              <span className="mt-0.5 block text-[11px] font-bold text-amber-200/80">
                                {copy.inclusionProvisional}
                              </span>
                            ) : null}
                          </span>
                          <span className="shrink-0 text-base font-black tabular-nums">
                            {formatEmergencyNprPrecise(line.monthlyEquivalentNpr)}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
              <p className="mt-4 text-base font-black sm:text-lg">
                {copy.monthlyBasis}:{" "}
                <span className={`tabular-nums ${light ? "text-emerald-800" : "text-lime-200"}`}>
                  {formatEmergencyNprPrecise(protectionResolved.finalMonthlyProtectionBasisNpr)}
                </span>
              </p>
            </section>

            {/* D — Protection period */}
            <section className={`w-full rounded-[1.85rem] border p-4 sm:p-5 lg:p-6 ${card}`}>
              <p className={`text-[11px] font-black uppercase tracking-[0.16em] ${softMuted}`}>
                {copy.protectionPeriod}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5 lg:gap-3">
                {PROTECTION_PERIOD_OPTIONS.map((opt) => {
                  const active =
                    !settings.useCustomProtectionMonths && settings.protectionMonths === opt.months;
                  return (
                    <button
                      key={opt.months}
                      type="button"
                      onClick={() => setProtectionMonths(opt.months, false)}
                      className={`min-h-[52px] rounded-2xl border px-3 py-3 text-sm font-black transition active:scale-[0.98] ${
                        active
                          ? light
                            ? "border-emerald-400 bg-emerald-100 text-emerald-950 shadow-sm"
                            : "border-lime-300/55 bg-gradient-to-br from-lime-300/25 to-emerald-400/15 text-lime-50 shadow-[0_12px_30px_-18px_rgba(163,230,53,0.7)]"
                          : light
                            ? "border-emerald-100 text-emerald-800"
                            : "border-white/10 bg-white/[0.03] text-emerald-100/70"
                      }`}
                      title={opt.education}
                    >
                      {opt.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setProtectionMonths(Number(customMonthsRaw) || settings.protectionMonths, true)}
                  className={`min-h-[52px] rounded-2xl border px-3 py-3 text-sm font-black transition active:scale-[0.98] ${
                    settings.useCustomProtectionMonths
                      ? light
                        ? "border-emerald-400 bg-emerald-100 text-emerald-950 shadow-sm"
                        : "border-lime-300/55 bg-gradient-to-br from-lime-300/25 to-emerald-400/15 text-lime-50 shadow-[0_12px_30px_-18px_rgba(163,230,53,0.7)]"
                      : light
                        ? "border-emerald-100 text-emerald-800"
                        : "border-white/10 bg-white/[0.03] text-emerald-100/70"
                  }`}
                >
                  {copy.customPeriod}
                </button>
              </div>
              {settings.useCustomProtectionMonths ? (
                <input
                  className={`mt-3 w-36 rounded-2xl border bg-transparent px-3 py-3 text-base font-black outline-none ${
                    light ? "border-emerald-200" : "border-white/15"
                  }`}
                  inputMode="numeric"
                  value={customMonthsRaw}
                  placeholder="Months"
                  onChange={(e) => {
                    const next = e.target.value.replace(/[^\d]/g, "");
                    setCustomMonthsRaw(next);
                    const n = Number(next);
                    if (n > 0) setProtectionMonths(n, true);
                  }}
                />
              ) : (
                <p className={`mt-3 text-xs font-semibold leading-relaxed sm:text-sm ${softMuted}`}>
                  {PROTECTION_PERIOD_OPTIONS.find((o) => o.months === settings.protectionMonths)?.education ??
                    "Custom protection period"}{" "}
                  — planning label, not a guarantee.
                </p>
              )}
            </section>

            {/* E — Primary actions */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setTxMode("contribution")}
                className="inline-flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-300 to-lime-300 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-500/25 sm:text-base"
              >
                <PiggyBank size={18} />
                {copy.addFunds}
              </button>
              <button
                type="button"
                onClick={() => setTxMode("withdrawal")}
                className={`inline-flex min-h-[56px] items-center justify-center gap-2 rounded-2xl border text-sm font-black sm:text-base ${
                  light ? "border-emerald-200 bg-white text-emerald-900" : "border-white/15 bg-white/5 text-white"
                }`}
              >
                <Wallet size={18} />
                {copy.withdraw}
              </button>
            </div>

            {txMode ? (
              <section className={`rounded-[1.85rem] border p-5 ${card}`}>
                <p className="text-lg font-black">
                  {txMode === "contribution" ? copy.addFunds : copy.withdraw}
                </p>
                <label className={`mt-4 block text-xs font-bold uppercase tracking-wide ${softMuted}`}>
                  Amount (NPR)
                  <input
                    className={`mt-2 w-full rounded-2xl border bg-transparent px-4 py-3.5 text-2xl font-black outline-none ${
                      light ? "border-emerald-200" : "border-white/15"
                    }`}
                    inputMode="decimal"
                    value={txAmount}
                    onChange={(e) => setTxAmount(sanitizeDecimalInput(e.target.value))}
                  />
                </label>
                <label className={`mt-3 block text-xs font-bold uppercase tracking-wide ${softMuted}`}>
                  {txMode === "contribution" ? copy.contributionNote : copy.withdrawalNote}
                  <input
                    className={`mt-2 w-full rounded-2xl border bg-transparent px-4 py-3 text-sm font-semibold outline-none ${
                      light ? "border-emerald-200" : "border-white/15"
                    }`}
                    value={txNote}
                    onChange={(e) => setTxNote(e.target.value.slice(0, 200))}
                  />
                </label>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={txBusy || parseAmount(txAmount) <= 0}
                    onClick={() => void applyTransaction(txMode)}
                    className="min-h-[48px] rounded-2xl bg-gradient-to-r from-emerald-300 to-lime-300 px-5 text-sm font-black text-emerald-950 disabled:opacity-50"
                  >
                    {copy.saveTransaction}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTxMode(null)}
                    className={`min-h-[48px] rounded-2xl border px-5 text-sm font-black ${
                      light ? "border-emerald-200" : "border-white/15"
                    }`}
                  >
                    Cancel
                  </button>
                </div>
              </section>
            ) : null}

            {/* F — Budget integration */}
            <SectionShell
              title={copy.budgetIntegration}
              defaultOpen={breakdown.isProvisional || breakdown.emergencyFundContributionExcludedNpr > 0}
              badge={breakdown.isProvisional ? "Review" : undefined}
              light={light}
            >
              <div className="grid gap-2 text-sm font-semibold">
                {[
                  [copy.originalMonthly, breakdown.budgetPlannerMonthlyTotalNpr],
                  [copy.grossMonthly, breakdown.grossMonthlyBudgetNpr],
                  [copy.yearlyTotal, breakdown.yearlyBudgetTotalNpr],
                  [copy.annualMonthlyEq, breakdown.annualMonthlyEquivalentNpr],
                  [copy.additionalAnnual, breakdown.additionalAnnualMonthlyAllocationsNpr],
                  [copy.annualAlreadyIncluded, breakdown.annualAllocationsAlreadyIncludedNpr],
                  [copy.totalNormalized, breakdown.totalNormalizedBudgetNpr],
                  [copy.efContributionExcluded, breakdown.emergencyFundContributionExcludedNpr],
                  [copy.otherUserExclusions, protectionResolved.otherUserExclusionsNpr],
                  [copy.essentialSelected, protectionResolved.essentialSelectedBudgetNpr],
                  [copy.finalBasis, protectionResolved.finalMonthlyProtectionBasisNpr],
                ].map(([label, value]) => (
                  <div key={String(label)} className="flex items-start justify-between gap-3">
                    <span className={`min-w-0 break-words ${softMuted}`}>{label}</span>
                    <span className="shrink-0 text-base font-black tabular-nums">
                      {formatEmergencyNprPrecise(Number(value))}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-3 border-t border-white/8 pt-3">
                  <span className={softMuted}>{copy.lastSync}</span>
                  <span className="text-sm font-black tabular-nums">
                    {settings.lastSuccessfulSyncAt
                      ? new Date(settings.lastSuccessfulSyncAt).toLocaleString()
                      : "—"}
                  </span>
                </div>
              </div>
              <p
                className={`mt-4 text-xs font-black uppercase tracking-wide ${
                  breakdown.isProvisional
                    ? "text-amber-200"
                    : light
                      ? "text-emerald-700"
                      : "text-lime-200/90"
                }`}
              >
                {breakdown.isProvisional ? copy.calculationProvisional : copy.calculationVerified}
              </p>
              {breakdown.isProvisional ? (
                <div className="mt-2 space-y-2">
                  <p className="rounded-xl border border-amber-300/30 bg-amber-400/10 px-3 py-2 text-xs font-semibold text-amber-50">
                    {copy.provisionalWarning}
                  </p>
                  {breakdown.provisionalLines.map((line) => (
                    <div
                      key={`review-${line.id}`}
                      className={`rounded-xl border px-3 py-2.5 ${
                        light ? "border-amber-200 bg-amber-50/80" : "border-amber-300/25 bg-amber-400/10"
                      }`}
                    >
                      <p className="text-xs font-black break-words">{line.name}</p>
                      <p className="mt-0.5 text-[11px] font-semibold opacity-70">
                        {formatEmergencyNprPrecise(line.monthlyEquivalentNpr)} / mo · {line.category}
                        {line.nearAmountMatch ? " · near amount match" : ""}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          className="rounded-lg border border-lime-300/40 bg-lime-300/15 px-2 py-1 text-[10px] font-black text-lime-100"
                          onClick={() => resolveYearlyAllocation(line.id, "separate")}
                        >
                          {copy.resolveSeparate}
                        </button>
                        <button
                          type="button"
                          className="rounded-lg border border-white/15 px-2 py-1 text-[10px] font-black"
                          onClick={() => resolveYearlyAllocation(line.id, "already_included")}
                        >
                          {copy.resolveAlreadyIncluded}
                        </button>
                        {(line.reviewCandidateMonthlyIds ?? []).slice(0, 1).map((monthlyId) => (
                          <button
                            key={monthlyId}
                            type="button"
                            className="rounded-lg border border-white/15 px-2 py-1 text-[10px] font-black"
                            onClick={() => resolveYearlyAllocation(line.id, "linked", monthlyId)}
                          >
                            {copy.resolveLinked}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  <Link href="/budget" className="inline-flex items-center gap-1 text-[11px] font-black text-lime-200">
                    {copy.reviewBudget} <ExternalLink size={11} />
                  </Link>
                </div>
              ) : null}
              {breakdown.userDecisionLines.length > 0 ? (
                <div className="mt-2 space-y-2">
                  {breakdown.userDecisionLines.map((line) => (
                    <div
                      key={`decision-${line.id}`}
                      className={`rounded-xl border px-3 py-2.5 ${
                        light ? "border-emerald-200 bg-emerald-50/80" : "border-white/10 bg-white/[0.04]"
                      }`}
                    >
                      <p className="text-xs font-black break-words">{line.name}</p>
                      <p className="mt-0.5 text-[11px] font-semibold opacity-70">
                        {inclusionLabel(line)} · {formatEmergencyNprPrecise(line.monthlyEquivalentNpr)} / mo
                      </p>
                      <button
                        type="button"
                        className="mt-2 rounded-lg border border-white/15 px-2 py-1 text-[10px] font-black"
                        onClick={() => resetYearlyAllocationDecision(line.id)}
                      >
                        {copy.resetDecision}
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="mt-3 max-h-56 space-y-1 overflow-y-auto text-[11px]">
                {breakdown.allLines.map((line) => (
                  <div
                    key={line.id}
                    className={`flex items-start justify-between gap-2 rounded-lg px-2 py-1.5 ${
                      light ? "bg-emerald-50/80" : "bg-white/[0.03]"
                    }`}
                  >
                    <span className="min-w-0 break-words">
                      <span className="font-black">{line.name}</span>
                      <span className="mt-0.5 block opacity-60">
                        {line.period} · {inclusionLabel(line)}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatEmergencyNprPrecise(line.monthlyEquivalentNpr)}
                    </span>
                  </div>
                ))}
              </div>
              <Link
                href="/budget"
                className={`mt-4 inline-flex items-center gap-1.5 text-sm font-black ${
                  light ? "text-emerald-700" : "text-lime-200"
                }`}
              >
                {copy.openBudgetPlanner} <ExternalLink size={13} />
              </Link>
            </SectionShell>

            {/* G — Safety journey */}
            <section className={`rounded-[1.85rem] border p-5 ${card}`}>
              <div className="flex items-center gap-3">
                <span
                  className={`grid h-11 w-11 place-items-center rounded-2xl ${
                    light
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-gradient-to-br from-emerald-300/25 to-lime-300/15 text-lime-200"
                  }`}
                >
                  <ShieldCheck size={20} />
                </span>
                <h2 className="text-lg font-black tracking-tight sm:text-xl">{copy.safetyJourney}</h2>
              </div>
              <div className="mt-5 space-y-4">
                {milestones.map((m) => (
                  <div key={m.months}>
                    <div className="flex items-center justify-between gap-3 text-sm font-bold">
                      <span className="min-w-0 break-words">
                        {m.months} Mo — {m.label}
                        {m.achieved ? " ✓" : ""}
                      </span>
                      <span className={`shrink-0 text-base font-black tabular-nums ${softMuted}`}>
                        {formatEmergencyNprPrecise(m.requiredReserveNpr)}
                      </span>
                    </div>
                    <div className={`mt-2 h-2.5 overflow-hidden rounded-full ${light ? "bg-emerald-100" : "bg-white/10"}`}>
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-300 to-lime-300"
                        style={{ width: `${m.progressPct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* H — Funding plan */}
            <SectionShell title={copy.fundingPlan} light={light}>
              {core.isFullyFunded ? (
                <p className={`text-base font-black ${light ? "text-emerald-700" : "text-lime-200"}`}>
                  {copy.fullyFunded}
                </p>
              ) : (
                <div className="space-y-5">
                  <div>
                    <p className={`text-[11px] font-black uppercase tracking-[0.14em] ${softMuted}`}>
                      {copy.monthlyContribution}
                    </p>
                    <input
                      className={`mt-2 w-full rounded-2xl border bg-transparent px-4 py-3.5 text-xl font-black outline-none ${
                        light ? "border-emerald-200" : "border-white/15"
                      }`}
                      inputMode="decimal"
                      value={contributionRaw}
                      placeholder="0"
                      onChange={(e) => {
                        const next = sanitizeDecimalInput(e.target.value);
                        setContributionRaw(next);
                        const amount = parseAmount(next);
                        setSettings((prev) => ({
                          ...prev,
                          fundingMethod: amount > 0 ? "monthly_contribution" : prev.fundingMethod,
                          plannedMonthlyContributionNpr: amount > 0 ? amount : null,
                          importedPlannedContributionFromBudget: false,
                        }));
                      }}
                    />
                    {plannedBudgetContribution > 0 ? (
                      <button
                        type="button"
                        className={`mt-2 text-left text-sm font-black underline-offset-2 hover:underline ${
                          light ? "text-emerald-700" : "text-lime-200"
                        }`}
                        onClick={() => {
                          setContributionRaw(String(plannedBudgetContribution));
                          setSettings((prev) => ({
                            ...prev,
                            fundingMethod: "monthly_contribution",
                            plannedMonthlyContributionNpr: plannedBudgetContribution,
                            importedPlannedContributionFromBudget: true,
                          }));
                        }}
                      >
                        {copy.importPlannedContribution} ({formatEmergencyNprPrecise(plannedBudgetContribution)})
                      </button>
                    ) : null}
                    {monthlyFunding ? (
                      <p className={`mt-3 text-sm font-semibold ${muted}`}>
                        {copy.estimatedMonths}: {monthlyFunding.estimatedMonthsRemaining} · {copy.estimatedCompletion}:{" "}
                        {monthlyFunding.estimatedCompletionDate
                          ? formatMonthYear(monthlyFunding.estimatedCompletionDate)
                          : "—"}
                      </p>
                    ) : (
                      <p className={`mt-3 text-sm font-semibold ${softMuted}`}>{copy.setContributionPrompt}</p>
                    )}
                  </div>
                  <div>
                    <p className={`text-[11px] font-black uppercase tracking-[0.14em] ${softMuted}`}>
                      {copy.targetDeadline}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {FUNDING_DEADLINE_OPTIONS.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            setDeadlineMonths(m);
                            setSettings((prev) => ({
                              ...prev,
                              fundingMethod: "target_deadline",
                              deadlineMonths: m,
                            }));
                          }}
                          className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-sm font-black ${
                            deadlineMonths === m
                              ? light
                                ? "border-emerald-400 bg-emerald-100 text-emerald-950"
                                : "border-lime-300/45 bg-lime-300/15 text-lime-100"
                              : light
                                ? "border-emerald-100 text-emerald-800"
                                : "border-white/10 text-emerald-100/70"
                          }`}
                        >
                          {m} mo
                        </button>
                      ))}
                    </div>
                    {deadlineFunding ? (
                      <p className="mt-3 text-sm font-semibold">
                        {copy.requiredContribution}:{" "}
                        <span className="text-lg font-black tabular-nums">
                          {formatEmergencyNpr(deadlineFunding.requiredMonthlyContributionNpr, 2)}
                        </span>
                        <span className={`mt-1 block text-xs ${softMuted}`}>
                          Required contribution — affordability is not claimed without additional financial data.
                        </span>
                      </p>
                    ) : null}
                  </div>
                </div>
              )}
            </SectionShell>

            {/* I — Simulator */}
            <SectionShell title={copy.simulator} light={light}>
              <p className={`text-sm font-semibold ${softMuted}`}>{copy.simulatorEstimateNote}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {SIMULATOR_SCENARIOS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSimScenario(s.id);
                      setSimOneTimeRaw(String(s.defaultOneTimeCostNpr));
                      if (core) {
                        setSimMonthlyRaw(String(Math.round(core.monthlyProtectionBasisNpr * s.expenseMultiplier)));
                      }
                    }}
                    className={`rounded-xl border px-3 py-2 text-xs font-black ${
                      simScenario === s.id
                        ? light
                          ? "border-emerald-400 bg-emerald-100 text-emerald-950"
                          : "border-lime-300/45 bg-lime-300/15 text-lime-100"
                        : light
                          ? "border-emerald-100 text-emerald-800"
                          : "border-white/10 text-emerald-100/70"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className={`text-xs font-bold uppercase tracking-wide ${softMuted}`}>
                  Simulated monthly
                  <input
                    className={`mt-2 w-full rounded-2xl border bg-transparent px-3 py-3 text-lg font-black outline-none ${
                      light ? "border-emerald-200" : "border-white/15"
                    }`}
                    inputMode="decimal"
                    value={simMonthlyRaw}
                    placeholder={String(Math.round(simMonthly))}
                    onChange={(e) => setSimMonthlyRaw(sanitizeDecimalInput(e.target.value))}
                  />
                </label>
                <label className={`text-xs font-bold uppercase tracking-wide ${softMuted}`}>
                  One-time cost
                  <input
                    className={`mt-2 w-full rounded-2xl border bg-transparent px-3 py-3 text-lg font-black outline-none ${
                      light ? "border-emerald-200" : "border-white/15"
                    }`}
                    inputMode="decimal"
                    value={simOneTimeRaw}
                    onChange={(e) => setSimOneTimeRaw(sanitizeDecimalInput(e.target.value))}
                  />
                </label>
              </div>
              {simulation ? (
                <div className="mt-4 grid grid-cols-2 gap-2.5 text-sm font-semibold">
                  <div className={`rounded-2xl border p-3 ${light ? "border-emerald-100 bg-emerald-50/70" : "border-white/8 bg-white/[0.04]"}`}>
                    Available:{" "}
                    <span className="block mt-1 text-base font-black tabular-nums">
                      {formatEmergencyNpr(simulation.availableSimulatedReserveNpr)}
                    </span>
                  </div>
                  <div className={`rounded-2xl border p-3 ${light ? "border-emerald-100 bg-emerald-50/70" : "border-white/8 bg-white/[0.04]"}`}>
                    Runway:{" "}
                    <span className="block mt-1 text-base font-black">
                      {simulation.simulatedSafetyRunwayMonths == null
                        ? "—"
                        : formatMonthsLabel(simulation.simulatedSafetyRunwayMonths)}
                    </span>
                  </div>
                  <div className={`rounded-2xl border p-3 ${light ? "border-emerald-100 bg-emerald-50/70" : "border-white/8 bg-white/[0.04]"}`}>
                    ~Days:{" "}
                    <span className="block mt-1 text-base font-black tabular-nums">
                      {simulation.approximateProtectionDays ?? "—"}
                    </span>
                  </div>
                  <div className={`rounded-2xl border p-3 ${light ? "border-emerald-100 bg-emerald-50/70" : "border-white/8 bg-white/[0.04]"}`}>
                    Uncovered:{" "}
                    <span className="block mt-1 text-base font-black tabular-nums">
                      {formatEmergencyNpr(simulation.uncoveredOneTimeCostNpr)}
                    </span>
                  </div>
                </div>
              ) : null}
            </SectionShell>

            {/* J — Annual payments */}
            {upcomingPayments.length > 0 ? (
              <section className={`rounded-[1.85rem] border p-5 ${card}`}>
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-2xl bg-amber-400/15 text-amber-200">
                    <CalendarClock size={20} />
                  </span>
                  <h2 className="text-lg font-black tracking-tight sm:text-xl">{copy.annualPayments}</h2>
                </div>
                <p className={`mt-2 text-sm font-semibold ${softMuted}`}>
                  Liquidity warnings only — not deducted from your emergency reserve automatically.
                </p>
                <div className="mt-4 space-y-2.5">
                  {upcomingPayments
                    .filter((p) => p.window !== "later")
                    .slice(0, 5)
                    .map((p) => (
                      <div
                        key={p.id}
                        className={`rounded-2xl border px-4 py-3 text-sm font-semibold ${
                          p.status === "overdue" || p.status === "due_today"
                            ? "border-amber-300/40 bg-amber-400/10"
                            : light
                              ? "border-emerald-100"
                              : "border-white/8 bg-white/[0.03]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <span className="min-w-0 break-words font-black">{p.name}</span>
                          <span className="shrink-0 text-base font-black tabular-nums">
                            {formatEmergencyNpr(p.amountNpr)}
                          </span>
                        </div>
                        <p className="mt-1.5 font-black text-amber-100/90">{p.statusLabel}</p>
                        <p className={`mt-0.5 ${softMuted}`}>
                          Due {p.dueDate} · remaining {formatEmergencyNpr(p.remainingObligationNpr)}
                        </p>
                      </div>
                    ))}
                </div>
              </section>
            ) : null}

            {/* K — Growth & history */}
            <SectionShell title={copy.growthHistory} light={light}>
              <div className="mb-3 flex flex-wrap gap-2">
                {([3, 6, 12, 24] as const).map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setGrowthHorizon(h)}
                    className={`min-h-[40px] rounded-xl border px-3 py-2 text-xs font-black ${
                      growthHorizon === h
                        ? light
                          ? "border-emerald-400 bg-emerald-100 text-emerald-950"
                          : "border-lime-300/45 bg-lime-300/15 text-lime-100"
                        : light
                          ? "border-emerald-100 text-emerald-800"
                          : "border-white/10 text-emerald-100/70"
                    }`}
                  >
                    {h} mo
                  </button>
                ))}
              </div>
              {growthPoints.length <= 1 && !settings.plannedMonthlyContributionNpr ? (
                <p className={`text-sm font-semibold ${softMuted}`}>{copy.noTransactions}</p>
              ) : (
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={growthPoints}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                      <XAxis dataKey="label" hide />
                      <YAxis hide domain={[0, "auto"]} />
                      <Tooltip
                        contentStyle={{
                          background: "#06291f",
                          border: "1px solid rgba(255,255,255,0.1)",
                          borderRadius: 12,
                          fontSize: 12,
                        }}
                      />
                      <Line
                        type="monotone"
                        dataKey="actualNpr"
                        stroke="#6ee7b7"
                        strokeWidth={2.5}
                        dot={false}
                        connectNulls={false}
                        name="Actual"
                      />
                      <Line
                        type="monotone"
                        dataKey="projectedNpr"
                        stroke="#bef264"
                        strokeWidth={2.5}
                        strokeDasharray="6 4"
                        dot={false}
                        connectNulls
                        name="Projected"
                      />
                      <Line
                        type="monotone"
                        dataKey="targetNpr"
                        stroke="rgba(255,255,255,0.35)"
                        strokeWidth={1.5}
                        dot={false}
                        name="Target"
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
              <div className="mt-4 max-h-44 space-y-1.5 overflow-y-auto text-sm">
                {settings.transactions.length === 0 ? (
                  <p className={softMuted}>{copy.noTransactions}</p>
                ) : (
                  [...settings.transactions]
                    .reverse()
                    .slice(0, 12)
                    .map((tx) => (
                      <div
                        key={tx.id}
                        className={`flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 ${
                          light ? "bg-emerald-50/80" : "bg-white/5"
                        }`}
                      >
                        <span className="min-w-0 break-words">
                          {tx.type === "contribution" ? "+" : "−"} {tx.date}
                          {tx.note ? ` · ${tx.note}` : ""}
                        </span>
                        <span className="shrink-0 text-base font-black tabular-nums">
                          {formatEmergencyNpr(tx.amountNpr)}
                        </span>
                      </div>
                    ))
                )}
              </div>
              {savingsGoals.length > 0 ? (
                <div className="mt-4">
                  <p className={`text-[11px] font-black uppercase tracking-[0.14em] ${softMuted}`}>
                    {copy.linkSavings}
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {savingsGoals
                      .filter((g) => /emergency/i.test(g.name) || /emergency/i.test(g.category) || g.templateId === "emergency")
                      .concat(
                        savingsGoals.filter(
                          (g) =>
                            !(
                              /emergency/i.test(g.name) ||
                              /emergency/i.test(g.category) ||
                              g.templateId === "emergency"
                            ),
                        ),
                      )
                      .slice(0, 6)
                      .map((g) => (
                        <label
                          key={g.id}
                          className="flex items-center justify-between gap-3 text-sm font-semibold"
                        >
                          <span className="min-w-0 truncate">
                            <input
                              type="checkbox"
                              className="mr-2"
                              checked={settings.linkedSavingsGoalIds.includes(g.id)}
                              onChange={() => toggleLinkedGoal(g.id)}
                            />
                            {g.name}
                          </span>
                          <span className="shrink-0 text-base font-black tabular-nums">
                            {formatEmergencyNpr(g.savedAmountNpr)}
                          </span>
                        </label>
                      ))}
                  </div>
                </div>
              ) : null}
            </SectionShell>

            {/* L — Insights */}
            <section className={`rounded-[1.85rem] border p-5 ${card}`}>
              <h2 className="text-lg font-black tracking-tight sm:text-xl">{copy.insights}</h2>
              <div className="mt-4 space-y-2.5">
                {insights.map((insight) => (
                  <article
                    key={insight.id}
                    className={`rounded-2xl border px-4 py-3.5 ${
                      insight.priority === "missing_budget" || insight.priority === "annual_obligation"
                        ? "border-amber-300/30 bg-amber-400/10"
                        : light
                          ? "border-emerald-100 bg-emerald-50/70"
                          : "border-white/8 bg-white/[0.03]"
                    }`}
                  >
                    <p className="text-sm font-black">{insight.title}</p>
                    <p className={`mt-1.5 text-sm font-medium leading-relaxed ${muted}`}>{insight.body}</p>
                    {insight.actionHref ? (
                      <Link
                        href={insight.actionHref}
                        className={`mt-2 inline-flex text-sm font-black ${
                          light ? "text-emerald-700" : "text-lime-200"
                        }`}
                      >
                        {insight.actionLabel ?? copy.openBudgetPlanner}
                      </Link>
                    ) : null}
                  </article>
                ))}
              </div>
            </section>
          </>
        ) : null}

        {showGuidance ? (
          <SectionShell title={copy.guidanceTitle} defaultOpen light={light}>
            <p className={`text-sm font-semibold ${softMuted}`}>{copy.guidanceHint}</p>
            <div className="mt-4 grid gap-3 text-sm font-semibold">
              <label className="flex items-center justify-between gap-2">
                Employment stability
                <select
                  className={`rounded-xl border bg-transparent px-3 py-2 ${
                    light ? "border-emerald-200" : "border-white/15"
                  }`}
                  value={settings.guidance?.employmentStability ?? "unknown"}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      guidance: {
                        employmentStability: e.target.value as "stable" | "unstable" | "unknown",
                        householdIncomeSources: prev.guidance?.householdIncomeSources ?? "unknown",
                        dependents: prev.guidance?.dependents ?? 0,
                        overseasEmployment: prev.guidance?.overseasEmployment ?? null,
                        significantRecurringObligations:
                          prev.guidance?.significantRecurringObligations ?? null,
                      },
                    }))
                  }
                >
                  <option value="unknown">Unknown</option>
                  <option value="stable">Stable</option>
                  <option value="unstable">Unstable</option>
                </select>
              </label>
              <label className="flex items-center justify-between gap-3">
                Income sources
                <select
                  className={`rounded-xl border bg-transparent px-3 py-2 ${
                    light ? "border-emerald-200" : "border-white/15"
                  }`}
                  value={settings.guidance?.householdIncomeSources ?? "unknown"}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      guidance: {
                        employmentStability: prev.guidance?.employmentStability ?? "unknown",
                        householdIncomeSources: e.target.value as "single" | "multiple" | "unknown",
                        dependents: prev.guidance?.dependents ?? 0,
                        overseasEmployment: prev.guidance?.overseasEmployment ?? null,
                        significantRecurringObligations:
                          prev.guidance?.significantRecurringObligations ?? null,
                      },
                    }))
                  }
                >
                  <option value="unknown">Unknown</option>
                  <option value="single">Single</option>
                  <option value="multiple">Multiple</option>
                </select>
              </label>
              <label className="flex items-center justify-between gap-3">
                Dependents
                <input
                  className={`w-24 rounded-xl border bg-transparent px-3 py-2 text-right font-black ${
                    light ? "border-emerald-200" : "border-white/15"
                  }`}
                  inputMode="numeric"
                  value={settings.guidance?.dependents ?? 0}
                  onChange={(e) => {
                    const n = Math.max(0, Math.min(20, Number(e.target.value.replace(/[^\d]/g, "") || 0)));
                    setSettings((prev) => ({
                      ...prev,
                      guidance: {
                        employmentStability: prev.guidance?.employmentStability ?? "unknown",
                        householdIncomeSources: prev.guidance?.householdIncomeSources ?? "unknown",
                        dependents: n,
                        overseasEmployment: prev.guidance?.overseasEmployment ?? null,
                        significantRecurringObligations:
                          prev.guidance?.significantRecurringObligations ?? null,
                      },
                    }));
                  }}
                />
              </label>
            </div>
            {guidanceText ? (
              <p
                className={`mt-4 rounded-2xl px-4 py-3 text-sm font-medium leading-relaxed ${
                  light ? "bg-emerald-50 text-emerald-900/80" : "bg-white/5 text-emerald-50/80"
                }`}
              >
                {guidanceText}
              </p>
            ) : null}
          </SectionShell>
        ) : null}

        {/* Keep optional AI analysis available but separate */}
        {core ? (
          <SectionShell title="Extended AI Safety Analysis (optional)" light={light}>
            <p className={`text-sm font-medium leading-relaxed ${muted}`}>
              Core Emergency Fund calculations are budget-powered and do not require AI. Optional narrative
              analysis remains available for storytelling only.
            </p>
            <Link
              href="#ef-ai-optional"
              className={`mt-3 inline-flex text-sm font-black ${light ? "text-emerald-700" : "text-lime-200"}`}
              id="ef-ai-optional"
            >
              Open optional analysis tools from Finance reports when needed.
            </Link>
          </SectionShell>
        ) : null}
      </div>
    </main>
  );
}
