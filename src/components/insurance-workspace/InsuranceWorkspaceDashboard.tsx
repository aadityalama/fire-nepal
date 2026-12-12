"use client";

import { ArrowLeft, Bell, CalendarDays, Plus, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { appToast } from "@/lib/toast";
import { InsurancePolicyCard } from "@/components/insurance-workspace/InsurancePolicyCard";
import { InsurancePolicyDetailsSheet } from "@/components/insurance-workspace/InsurancePolicyDetailsSheet";
import { InsurancePolicySheet } from "@/components/insurance-workspace/InsurancePolicySheet";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import {
  createInsurancePolicy,
  deleteInsurancePolicy,
  ensureInsuranceSchema,
  fetchInsurancePolicies,
  publishInsuranceRuntimeProbe,
  updateInsurancePolicy,
} from "@/lib/insurance/insurance-api";
import { InsuranceFamilyProfileSheet } from "@/components/insurance-workspace/InsuranceFamilyProfileSheet";
import { InsuranceRecommendationPanelV2 } from "@/components/insurance-workspace/InsuranceRecommendationPanelV2";
import { computeInsuranceRecommendationV2 } from "@/lib/insurance/insurance-engine-v2";
import {
  collectPremiumReminderNotifications,
  dismissPremiumReminder,
} from "@/lib/insurance/insurance-premium-reminders";
import {
  cacheInsurancePoliciesLocally,
  clearInsuranceCloudPrimary,
  clearInsuranceWorkspaceCache,
  countInsurancePoliciesInLocalStorage,
  createPolicyId,
  loadInsuranceWorkspaceState,
  markInsuranceCloudPrimary,
  replaceInsuranceCacheWithCloud,
  saveInsuranceWorkspaceState,
} from "@/lib/insurance/insurance-storage";
import type { InsurancePolicy, InsurancePolicyFormInput, InsuranceWorkspaceState } from "@/lib/insurance/insurance-types";
import {
  normalizeInsurancePolicy,
  resolveExpiryFromTerm,
  syncLegacyDocumentFields,
} from "@/lib/insurance/insurance-normalize";
import { useInsuranceEngineV2Inputs } from "@/lib/insurance/use-insurance-engine-v2-inputs";
import {
  derivePolicyStatus,
  formatDisplayDate,
  applyTrackerSnapshot,
  sortPoliciesByPremiumDue,
  upcomingRenewals,
} from "@/lib/insurance/insurance-utils";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { BackToReturnChecklistBannerSlot } from "@/components/return-to-nepal/BackToReturnChecklistBannerSlot";

const glassCard = "rounded-[1.5rem] border border-white/10 bg-white/[0.055] backdrop-blur-xl sm:rounded-[1.65rem]";

function withDerivedStatus(policies: InsurancePolicy[]): InsurancePolicy[] {
  if (!Array.isArray(policies)) return [];
  return policies.flatMap((policy) => {
    try {
      const normalized = normalizeInsurancePolicy(policy);
      return [
        {
          ...normalized,
          status: derivePolicyStatus(normalized.expiryDate ?? ""),
        },
      ];
    } catch {
      // Skip corrupt legacy rows rather than blanking the whole Insurance page.
      return [];
    }
  });
}

function createLocalPolicy(
  input: InsurancePolicyFormInput,
  sortOrder: number,
  existing?: InsurancePolicy,
): InsurancePolicy {
  const now = new Date().toISOString();
  const safeTrim = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const docs = syncLegacyDocumentFields({
    documents: Array.isArray(input.documents) ? input.documents : [],
    documentDataUrl: input.documentDataUrl ?? null,
    documentFileName: input.documentFileName ?? null,
  });
  const expiryDate = resolveExpiryFromTerm(input.startDate ?? "", input.policyTermYears ?? 0, input.expiryDate ?? "");
  return applyTrackerSnapshot(
    normalizeInsurancePolicy({
      id: existing?.id ?? createPolicyId(),
      type: input.type,
      provider: safeTrim(input.provider) || "Unknown provider",
      coverageAmountNpr: Math.max(0, Math.round(Number(input.coverageAmountNpr) || 0)),
      premiumNpr: Math.max(0, Math.round(Number(input.premiumNpr) || 0)),
      paymentFrequency: input.paymentFrequency || "yearly",
      startDate: typeof input.startDate === "string" ? input.startDate : "",
      expiryDate,
      policyTermYears: Math.max(0, Math.round(Number(input.policyTermYears) || 0)),
      nominee: safeTrim(input.nominee),
      familyMembersCovered: Array.isArray(input.familyMembersCovered) ? input.familyMembersCovered : [],
      notes: safeTrim(input.notes),
      agentName: safeTrim(input.agentName),
      agentPhone: safeTrim(input.agentPhone),
      branch: safeTrim(input.branch),
      policyNumber: safeTrim(input.policyNumber),
      proposalNumber: safeTrim(input.proposalNumber),
      pan: safeTrim(input.pan),
      medicalNotes: safeTrim(input.medicalNotes),
      premiumHistory: Array.isArray(input.premiumHistory) ? input.premiumHistory : existing?.premiumHistory ?? [],
      ...docs,
      status: derivePolicyStatus(expiryDate),
      sortOrder: existing?.sortOrder ?? sortOrder,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }),
  );
}

export function InsuranceWorkspaceDashboard() {
  const { user } = useProductAuth();
  const { income, budget, family, recalculate, saveFamily } = useInsuranceEngineV2Inputs();
  const [state, setState] = useState<InsuranceWorkspaceState>(() => ({ version: 1, policies: [] }));
  const [hydrated, setHydrated] = useState(false);
  const [cloudReady, setCloudReady] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<InsurancePolicy | null>(null);
  const [detailsPolicy, setDetailsPolicy] = useState<InsurancePolicy | null>(null);
  const [familySheetOpen, setFamilySheetOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [todayKey, setTodayKey] = useState(() => new Date().toDateString());

  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      const local = loadInsuranceWorkspaceState();
      const localCountBefore = local.policies.length;
      const browser = typeof navigator !== "undefined" ? navigator.userAgent : "unknown";

      publishInsuranceRuntimeProbe({
        at: new Date().toISOString(),
        browser,
        userId: user?.id ?? null,
        dataLoadedFrom: "pending",
        renderedSource: "pending",
        supabasePolicyCount: 0,
        localStoragePolicyCount: localCountBefore,
        localStoragePolicyCountAfterCache: localCountBefore,
        policyIds: [],
        uploadedCount: 0,
        protectionScorePct: null,
        table: "finance_insurance_policies",
        supabaseUrl: null,
      });

      if (!(isSupabaseConfigured() && user?.id)) {
        // Signed-out / no Supabase: local cache only.
        if (!cancelled) {
          setState({ version: 1, policies: withDerivedStatus(local.policies) });
          setCloudReady(false);
          setHydrated(true);
          publishInsuranceRuntimeProbe({
            at: new Date().toISOString(),
            browser,
            userId: user?.id ?? null,
            dataLoadedFrom: "localStorage",
            renderedSource: "localStorage",
            supabasePolicyCount: 0,
            localStoragePolicyCount: localCountBefore,
            localStoragePolicyCountAfterCache: localCountBefore,
            policyIds: local.policies.map((p) => p.id),
            uploadedCount: 0,
            protectionScorePct: null,
            table: null,
            supabaseUrl: null,
          });
        }
        return;
      }

      // Authenticated: never paint browser-local policies as source of truth.
      // Instant empty shell until Supabase responds; localStorage is offline cache only.
      if (!cancelled) {
        setState({ version: 1, policies: [] });
        setCloudReady(false);
      }

      try {
        const schema = await ensureInsuranceSchema();
        if (!schema.tableExists && !schema.ok) {
          throw new Error(schema.message || "Insurance cloud table is not available yet.");
        }

        // Supabase is the only source of truth after login.
        // Do NOT upload browser-local policies into cloud on hydrate — that causes
        // Chrome/Safari/Naver divergence for the same user.
        const fresh = await fetchInsurancePolicies();
        const cloudPolicies = withDerivedStatus(fresh.policies);

        // Overwrite offline cache with cloud snapshot (including empty).
        replaceInsuranceCacheWithCloud(cloudPolicies);
        markInsuranceCloudPrimary(user.id);

        if (!cancelled) {
          setState({ version: 1, policies: cloudPolicies });
          setCloudReady(true);
          setHydrated(true);
          publishInsuranceRuntimeProbe({
            at: new Date().toISOString(),
            browser,
            userId: user.id,
            dataLoadedFrom: "supabase",
            renderedSource: "supabase",
            supabasePolicyCount: cloudPolicies.length,
            localStoragePolicyCount: localCountBefore,
            localStoragePolicyCountAfterCache: countInsurancePoliciesInLocalStorage(),
            policyIds: fresh.policyIds,
            uploadedCount: 0,
            protectionScorePct: null,
            table: fresh.meta?.table ?? "finance_insurance_policies",
            supabaseUrl: fresh.meta?.supabaseUrl ?? null,
          });
        }
      } catch (error) {
        console.error("[insurance-workspace] hydrate failed — trying fresh Supabase fetch", error);
        try {
          const remote = await fetchInsurancePolicies();
          const cloudPolicies = withDerivedStatus(remote.policies);
          replaceInsuranceCacheWithCloud(cloudPolicies);
          markInsuranceCloudPrimary(user.id);
          if (!cancelled) {
            setState({ version: 1, policies: cloudPolicies });
            setCloudReady(true);
            setHydrated(true);
            publishInsuranceRuntimeProbe({
              at: new Date().toISOString(),
              browser,
              userId: user.id,
              dataLoadedFrom: "supabase",
              renderedSource: "supabase",
              supabasePolicyCount: cloudPolicies.length,
              localStoragePolicyCount: localCountBefore,
              localStoragePolicyCountAfterCache: countInsurancePoliciesInLocalStorage(),
              policyIds: remote.policyIds,
              uploadedCount: 0,
              protectionScorePct: null,
              table: remote.meta?.table ?? "finance_insurance_policies",
              supabaseUrl: remote.meta?.supabaseUrl ?? null,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        } catch (fetchError) {
          console.error("[insurance-workspace] cloud fetch failed — empty UI (not localStorage)", fetchError);
          clearInsuranceCloudPrimary(user.id);
          clearInsuranceWorkspaceCache();
          if (!cancelled) {
            setState({ version: 1, policies: [] });
            setCloudReady(false);
            setHydrated(true);
            publishInsuranceRuntimeProbe({
              at: new Date().toISOString(),
              browser,
              userId: user.id,
              dataLoadedFrom: "supabase",
              renderedSource: "supabase",
              supabasePolicyCount: 0,
              localStoragePolicyCount: localCountBefore,
              localStoragePolicyCountAfterCache: countInsurancePoliciesInLocalStorage(),
              policyIds: [],
              uploadedCount: 0,
              protectionScorePct: null,
              table: "finance_insurance_policies",
              supabaseUrl: null,
              error: fetchError instanceof Error ? fetchError.message : String(fetchError),
            });
            appToast.error(
              fetchError instanceof Error ? fetchError.message : "Could not load insurance from Supabase.",
              { id: "insurance-hydrate-error" },
            );
          }
        }
      }
    }

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!hydrated) return;
    // While logged-in hydrate is in flight, do not persist pre-cloud local as durable cache.
    if (user?.id && isSupabaseConfigured() && !cloudReady) return;
    cacheInsurancePoliciesLocally(state.policies);
  }, [state, hydrated, cloudReady, user?.id]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const next = new Date().toDateString();
      setTodayKey((current) => (current === next ? current : next));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const policies = useMemo(() => withDerivedStatus(state.policies), [state.policies]);
  const sortedPolicies = useMemo(
    () => sortPoliciesByPremiumDue(policies),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-sort when calendar day changes
    [policies, todayKey],
  );
  const recommendation = useMemo(() => {
    try {
      return computeInsuranceRecommendationV2({ policies, income, budget, family });
    } catch {
      return computeInsuranceRecommendationV2({
        policies: [],
        income,
        budget,
        family,
      });
    }
  }, [policies, income, budget, family]);
  const renewals = useMemo(() => {
    try {
      return upcomingRenewals(policies, 90);
    } catch {
      return [];
    }
  }, [policies]);

  useEffect(() => {
    if (!hydrated || !cloudReady) return;
    publishInsuranceRuntimeProbe({
      at: new Date().toISOString(),
      browser: typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
      userId: user?.id ?? null,
      dataLoadedFrom: "supabase",
      renderedSource: "supabase",
      supabasePolicyCount: policies.length,
      localStoragePolicyCount: countInsurancePoliciesInLocalStorage(),
      localStoragePolicyCountAfterCache: countInsurancePoliciesInLocalStorage(),
      policyIds: policies.map((p) => p.id),
      uploadedCount: 0,
      protectionScorePct: recommendation.protectionScorePct,
      engineInputs: {
        monthlyIncomeNpr: income.stableAverageMonthlyNpr ?? 0,
        adults: family.dependentAdults,
        children: family.dependentChildren,
        totalSavingsNpr: 0,
      },
      table: "finance_insurance_policies",
      supabaseUrl: null,
    });
  }, [
    hydrated,
    cloudReady,
    policies,
    recommendation.protectionScorePct,
    income.stableAverageMonthlyNpr,
    family.dependentAdults,
    family.dependentChildren,
    user?.id,
  ]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      const notifications = collectPremiumReminderNotifications(policies);
      for (const item of notifications) {
        appToast.info(item.message, { id: `insurance-premium-${item.key}` });
        dismissPremiumReminder(item.key);
      }
    } catch {
      /* ignore reminder failures — never blank the page */
    }
  }, [hydrated, policies, todayKey]);

  const persistLocalState = useCallback((next: InsuranceWorkspaceState) => {
    const normalized = { version: 1 as const, policies: withDerivedStatus(next.policies) };
    setState(normalized);
    saveInsuranceWorkspaceState(normalized);
  }, []);

  const reloadPoliciesFromCloud = useCallback(async () => {
    const remote = await fetchInsurancePolicies();
    const next = { version: 1 as const, policies: withDerivedStatus(remote.policies) };
    setState(next);
    replaceInsuranceCacheWithCloud(next.policies);
    return next;
  }, []);

  const handleSavePolicy = useCallback(
    async (input: InsurancePolicyFormInput, editingId?: string) => {
      setSaving(true);

      try {
        if (cloudReady && isSupabaseConfigured() && user?.id) {
          try {
            let saved: InsurancePolicy;
            if (editingId) {
              saved = await updateInsurancePolicy(editingId, input);
            } else {
              saved = await createInsurancePolicy(input);
            }

            try {
              await reloadPoliciesFromCloud();
            } catch (reloadError) {
              if (process.env.NODE_ENV !== "production") {
                console.error("[insurance-workspace] reload after save failed; applying returned policy", reloadError);
              }
              const normalized = normalizeInsurancePolicy(saved);
              const nextPolicies = editingId
                ? state.policies.map((policy) => (policy.id === editingId ? normalized : policy))
                : [...state.policies.filter((policy) => policy.id !== normalized.id), normalized];
              setState({ version: 1, policies: withDerivedStatus(nextPolicies) });
              cacheInsurancePoliciesLocally(nextPolicies);
            }

            appToast.success(editingId ? "Policy updated." : "Policy saved.", { id: "insurance-save" });
            setSheetOpen(false);
            setEditingPolicy(null);
            recalculate();
            return;
          } catch (error) {
            const message = error instanceof Error ? error.message : "Could not save policy. Please try again.";
            if (process.env.NODE_ENV !== "production") {
              console.error("[insurance-workspace] cloud save failed", error);
            }
            appToast.error(message, { id: "insurance-save-error" });
            return;
          }
        }

        if (editingId) {
          const existing = state.policies.find((policy) => policy.id === editingId);
          const nextPolicy = createLocalPolicy(input, state.policies.length, existing);
          persistLocalState({
            version: 1,
            policies: state.policies.map((policy) => (policy.id === editingId ? nextPolicy : policy)),
          });
          appToast.success("Policy updated.", { id: "insurance-save" });
        } else {
          persistLocalState({
            version: 1,
            policies: [...state.policies, createLocalPolicy(input, state.policies.length)],
          });
          appToast.success("Policy saved.", { id: "insurance-save" });
        }
        setSheetOpen(false);
        setEditingPolicy(null);
        recalculate();
      } catch (error) {
        appToast.error(error instanceof Error ? error.message : "Could not save policy. Please try again.", {
          id: "insurance-save-error",
        });
        // Keep the form open — never rethrow (avoids blanking the page).
      } finally {
        setSaving(false);
      }
    },
    [cloudReady, persistLocalState, recalculate, reloadPoliciesFromCloud, state.policies, user],
  );

  const handleDeletePolicy = useCallback(
    async (policy: InsurancePolicy) => {
      try {
        if (cloudReady && isSupabaseConfigured() && user?.id) {
          try {
            await deleteInsurancePolicy(policy.id);
            await reloadPoliciesFromCloud();
            appToast.success("Policy deleted.", { id: "insurance-delete" });
            recalculate();
            return;
          } catch (error) {
            const message = error instanceof Error ? error.message : "";
            if (process.env.NODE_ENV !== "production") {
              console.error("[insurance-workspace] cloud delete failed", error);
            }
            appToast.error(message || "Could not delete policy. Please try again.", {
              id: "insurance-delete-error",
            });
            return;
          }
        }
        persistLocalState({
          version: 1,
          policies: state.policies.filter((item) => item.id !== policy.id),
        });
        appToast.success("Policy deleted.", { id: "insurance-delete" });
        recalculate();
      } catch (error) {
        appToast.error(error instanceof Error ? error.message : "Could not delete policy. Please try again.", {
          id: "insurance-delete-error",
        });
      }
    },
    [cloudReady, persistLocalState, recalculate, reloadPoliciesFromCloud, state.policies, user],
  );

  const detailsPolicyFresh = useMemo(() => {
    if (!detailsPolicy) return null;
    return policies.find((policy) => policy.id === detailsPolicy.id) ?? detailsPolicy;
  }, [policies, detailsPolicy]);

  return (
    <main className="min-h-[100dvh] overflow-x-clip bg-[#020806] px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-[calc(0.85rem+env(safe-area-inset-top,0px))] text-white sm:px-6 lg:px-8">
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden>
        <div className="absolute -left-24 top-8 h-72 w-72 rounded-full bg-emerald-400/18 blur-3xl" />
        <div className="absolute -right-24 top-52 h-80 w-80 rounded-full bg-lime-300/12 blur-3xl" />
      </div>

      <div className="relative mx-auto flex w-full max-w-lg flex-col gap-4 lg:max-w-6xl lg:gap-5">
        <BackToReturnChecklistBannerSlot />
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link
              href="/finance"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 text-xs font-black text-emerald-50 backdrop-blur-xl"
            >
              <ArrowLeft size={15} /> Finance
            </Link>
            <h1 className="mt-3 text-[2rem] font-black tracking-[-0.05em] text-white sm:text-[2.35rem] lg:text-5xl">
              Insurance
            </h1>
            <p className="mt-1 text-sm font-semibold text-emerald-100/58">
              Simplified protection estimates from Cashflow, Budget Planner, and Family Profile.
            </p>
            <p className="mt-2 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-100/40" data-insurance-source={cloudReady ? "supabase" : "local"}>
              {cloudReady
                ? `Synced · Supabase · ${policies.length} policies`
                : hydrated
                  ? `Offline cache · ${policies.length} policies`
                  : "Syncing from Supabase…"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => recalculate()}
            className="grid h-11 w-11 place-items-center rounded-full border border-white/10 bg-white/[0.06] text-lime-200"
            aria-label="Recalculate protection"
          >
            <RefreshCw size={18} />
          </button>
        </header>

        <InsuranceRecommendationPanelV2
          recommendation={recommendation}
          onEditFamily={() => setFamilySheetOpen(true)}
          onRecalculate={() => recalculate()}
        />

        <section>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-sm font-black uppercase tracking-[0.16em] text-emerald-100/55">My Policies</h2>
            <span className="rounded-full bg-white/[0.06] px-3 py-1 text-xs font-black text-lime-100">
              {sortedPolicies.length} total
            </span>
          </div>
          <div className="space-y-3">
            {sortedPolicies.length === 0 ? (
              <div className={`${glassCard} p-6 text-center`} role="status">
                <p className="text-sm font-black text-white">No policies yet</p>
                <p className="mt-1 text-xs font-semibold text-emerald-100/50">
                  Add health or life cover — FIRE AI fills the rest.
                </p>
              </div>
            ) : (
              sortedPolicies.map((policy, index) => (
                <InsurancePolicyCard
                  key={policy.id}
                  policy={policy}
                  index={index}
                  onEdit={(item) => {
                    setEditingPolicy(item);
                    setSheetOpen(true);
                  }}
                  onDelete={(item) => void handleDeletePolicy(item)}
                  onOpenDetails={(item) => setDetailsPolicy(item)}
                />
              ))
            )}
          </div>
        </section>

        <button
          type="button"
          onClick={() => {
            setEditingPolicy(null);
            setSheetOpen(true);
          }}
          className="min-h-[56px] w-full touch-manipulation rounded-[1.5rem] bg-gradient-to-r from-emerald-300 to-lime-300 text-base font-black text-emerald-950 shadow-[0_20px_60px_-24px_rgba(16,185,129,0.65)] transition active:scale-[0.985]"
        >
          <span className="inline-flex items-center gap-2">
            <Plus size={20} strokeWidth={2.5} /> Add Policy
          </span>
        </button>

        <section className={`${glassCard} p-4 sm:p-5`}>
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarDays size={16} className="text-lime-200" />
              <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/50">Upcoming renewals</p>
            </div>
            {renewals.length > 0 ? (
              <span className="relative inline-flex items-center gap-1 rounded-full border border-amber-300/35 bg-amber-400/12 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-amber-100">
                <Bell size={12} />
                {renewals.length}
              </span>
            ) : null}
          </div>
          {renewals.length === 0 ? (
            <p className="text-sm font-semibold text-emerald-100/50">No renewals in the next 90 days.</p>
          ) : (
            <div className="space-y-2.5">
              {renewals.map(({ policy, daysRemaining }) => (
                <div
                  key={policy.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-white">{policy.provider}</p>
                    <p className="mt-0.5 text-xs font-semibold text-emerald-100/50">
                      {formatDisplayDate(policy.expiryDate)} ·{" "}
                      {daysRemaining < 0 ? "Overdue" : `${daysRemaining} days left`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPolicy(policy);
                      setSheetOpen(true);
                    }}
                    className="shrink-0 rounded-full bg-gradient-to-r from-emerald-300 to-lime-300 px-3 py-2 text-[11px] font-black text-emerald-950"
                  >
                    Renew Now
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

      </div>

      <InsuranceFamilyProfileSheet
        open={familySheetOpen}
        profile={family}
        budgetLines={budget.lines}
        onClose={() => setFamilySheetOpen(false)}
        onSave={async (next) => {
          await saveFamily(next);
          appToast.success("Family profile saved.", { id: "insurance-family-save" });
        }}
      />

      <InsurancePolicyDetailsSheet
        open={Boolean(detailsPolicyFresh)}
        policy={detailsPolicyFresh ? withDerivedStatus([detailsPolicyFresh])[0] : null}
        onClose={() => setDetailsPolicy(null)}
        onEdit={(item) => {
          setDetailsPolicy(null);
          setEditingPolicy(item);
          setSheetOpen(true);
        }}
        onUpdate={async (input, policyId) => {
          try {
            await handleSavePolicy(input, policyId);
            setDetailsPolicy((current) => {
              if (!current || current.id !== policyId) return current;
              try {
                return createLocalPolicy(input, current.sortOrder, current);
              } catch {
                return current;
              }
            });
          } catch (error) {
            if (process.env.NODE_ENV !== "production") {
              console.error("[insurance-workspace] details update failed", error);
            }
          }
        }}
      />

      <InsurancePolicySheet
        open={sheetOpen}
        editingPolicy={editingPolicy}
        onClose={() => {
          setSheetOpen(false);
          setEditingPolicy(null);
        }}
        onSave={handleSavePolicy}
        saving={saving}
      />
    </main>
  );
}
