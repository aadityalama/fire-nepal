"use client";

import { ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import type { InsuranceBudgetLine } from "@/lib/insurance/insurance-budget-basis";
import type { InsuranceFamilyProfile } from "@/lib/insurance/insurance-family-profile";

type Props = {
  open: boolean;
  profile: InsuranceFamilyProfile;
  budgetLines: InsuranceBudgetLine[];
  onClose: () => void;
  onSave: (next: InsuranceFamilyProfile) => void | Promise<void>;
};

function NumberField({
  label,
  value,
  onChange,
  hint,
  min = 0,
  step = 1,
  compact,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  hint?: string;
  min?: number;
  step?: number;
  compact?: boolean;
}) {
  return (
    <label className="block min-w-0">
      <span className="text-[10px] font-black uppercase tracking-[0.12em] text-emerald-100/45">{label}</span>
      <input
        type="number"
        inputMode="decimal"
        min={min}
        step={step}
        value={value ?? ""}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw.trim() === "") {
            onChange(null);
            return;
          }
          const n = Number(raw);
          onChange(Number.isFinite(n) ? n : null);
        }}
        className={`mt-1 w-full rounded-xl border border-white/10 bg-black/25 px-2.5 text-sm font-semibold text-white outline-none focus:border-emerald-300/40 ${
          compact ? "py-2" : "py-2.5"
        }`}
      />
      {hint ? <span className="mt-0.5 block text-[10px] font-semibold leading-snug text-emerald-100/35">{hint}</span> : null}
    </label>
  );
}

function InsuranceFamilyProfileForm({
  profile,
  budgetLines,
  onClose,
  onSave,
}: Omit<Props, "open">) {
  const [draft, setDraft] = useState(profile);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const selected = useMemo(() => new Set(draft.continuingExpenseRecordIds), [draft.continuingExpenseRecordIds]);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave({
        ...draft,
        confirmed: true,
        confirmedContinuingExpenses: true,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 sm:items-center sm:p-3">
      <div
        className="absolute inset-0"
        onClick={onClose}
        onKeyDown={() => undefined}
        role="presentation"
      />
      <div className="relative z-[81] flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[1.5rem] border border-white/10 bg-[#04140f] shadow-2xl sm:rounded-[1.75rem]">
        <div className="shrink-0 border-b border-white/10 px-4 pb-3 pt-4 sm:px-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/50">
                Family Profile
              </p>
              <h2 className="mt-1 text-lg font-black tracking-[-0.04em] text-white sm:text-xl">
                Dependents & protection years
              </h2>
              <p className="mt-1 text-[11px] font-semibold leading-snug text-emerald-100/45">
                Income and Budget essentials load automatically. Advanced assumptions are optional.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 rounded-full border border-white/10 px-3 py-1.5 text-xs font-black text-emerald-100/70"
            >
              Close
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-5">
          <div className="grid grid-cols-3 gap-2">
            <NumberField
              compact
              label="Adults"
              value={draft.dependentAdults}
              onChange={(v) => setDraft((d) => ({ ...d, dependentAdults: Math.max(0, Math.round(v ?? 0)) }))}
            />
            <NumberField
              compact
              label="Children"
              value={draft.dependentChildren}
              onChange={(v) => setDraft((d) => ({ ...d, dependentChildren: Math.max(0, Math.round(v ?? 0)) }))}
            />
            <NumberField
              compact
              label="Other"
              value={draft.otherDependents}
              onChange={(v) => setDraft((d) => ({ ...d, otherDependents: Math.max(0, Math.round(v ?? 0)) }))}
            />
          </div>

          <div className="mt-3">
            <NumberField
              compact
              label="Family protection duration (years)"
              value={draft.protectionYears}
              onChange={(v) => setDraft((d) => ({ ...d, protectionYears: v }))}
              hint="Years of essential spending life cover should replace"
            />
          </div>

          <div className="mt-4 overflow-hidden rounded-2xl border border-white/10">
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 bg-white/[0.04] px-3.5 py-3 text-left"
              aria-expanded={advancedOpen}
            >
              <span>
                <span className="block text-[11px] font-black uppercase tracking-[0.14em] text-emerald-100/55">
                  Advanced Settings
                </span>
                <span className="mt-0.5 block text-[11px] font-semibold text-emerald-100/40">
                  Survivor income, health, CI & disability — optional
                </span>
              </span>
              <ChevronDown
                size={16}
                className={`shrink-0 text-emerald-100/55 transition ${advancedOpen ? "rotate-180" : ""}`}
              />
            </button>
            {advancedOpen ? (
              <div className="space-y-3 border-t border-white/10 px-3.5 py-3">
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <NumberField
                    compact
                    label="Survivor income (NPR / mo)"
                    value={draft.confirmedSurvivorIncomeMonthlyNpr}
                    onChange={(v) => setDraft((d) => ({ ...d, confirmedSurvivorIncomeMonthlyNpr: v }))}
                  />
                  <NumberField
                    compact
                    label="Insurance budget (NPR / mo)"
                    value={draft.insuranceBudgetMonthlyNpr}
                    onChange={(v) => setDraft((d) => ({ ...d, insuranceBudgetMonthlyNpr: v }))}
                    hint="Affordability only — not a quote"
                  />
                  <NumberField
                    compact
                    label="Annual medical need (NPR)"
                    value={draft.estimatedAnnualMedicalNeedNpr}
                    onChange={(v) => setDraft((d) => ({ ...d, estimatedAnnualMedicalNeedNpr: v }))}
                    step={1000}
                  />
                  <NumberField
                    compact
                    label="Uncovered treatment (NPR)"
                    value={draft.uncoveredTreatmentCostNpr}
                    onChange={(v) => setDraft((d) => ({ ...d, uncoveredTreatmentCostNpr: v }))}
                    step={1000}
                  />
                  <NumberField
                    compact
                    label="CI recovery months"
                    value={draft.recoveryMonths}
                    onChange={(v) => setDraft((d) => ({ ...d, recoveryMonths: v }))}
                  />
                  <NumberField
                    compact
                    label="Confirmed CI benefits (NPR)"
                    value={draft.confirmedCriticalBenefitsNpr}
                    onChange={(v) => setDraft((d) => ({ ...d, confirmedCriticalBenefitsNpr: v }))}
                    hint="Non-policy only"
                    step={1000}
                  />
                  <NumberField
                    compact
                    label="Disability months"
                    value={draft.disabilityMonths}
                    onChange={(v) => setDraft((d) => ({ ...d, disabilityMonths: v }))}
                  />
                  <NumberField
                    compact
                    label="Disability benefits (NPR / mo)"
                    value={draft.disabilityBenefitMonthlyNpr}
                    onChange={(v) => setDraft((d) => ({ ...d, disabilityBenefitMonthlyNpr: v }))}
                  />
                </div>

                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.12em] text-emerald-100/45">
                    Continuing expense override
                  </p>
                  <p className="mt-1 text-[11px] font-semibold text-emerald-100/40">
                    Optional. Leave unchecked to use Budget Planner essentials automatically.
                  </p>
                  <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto">
                    {budgetLines.length === 0 ? (
                      <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] font-semibold text-emerald-100/45">
                        No Budget Planner lines yet.
                      </p>
                    ) : (
                      budgetLines.map((line) => {
                        const checked = selected.has(line.id);
                        return (
                          <label
                            key={line.id}
                            className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-2"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setDraft((d) => {
                                  const set = new Set(d.continuingExpenseRecordIds);
                                  if (set.has(line.id)) set.delete(line.id);
                                  else set.add(line.id);
                                  return { ...d, continuingExpenseRecordIds: [...set] };
                                });
                              }}
                              className="mt-0.5"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-black text-white">{line.name}</span>
                              <span className="mt-0.5 block text-[10px] font-semibold text-emerald-100/40">
                                {line.category} · NPR{" "}
                                {Math.round(line.monthlyEquivalentNpr).toLocaleString("en-NP")}/mo
                              </span>
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="shrink-0 border-t border-white/10 bg-[#04140f]/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="min-h-[48px] w-full rounded-2xl bg-gradient-to-r from-emerald-300 to-lime-300 text-sm font-black text-emerald-950 disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save & Calculate"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function InsuranceFamilyProfileSheet({ open, profile, budgetLines, onClose, onSave }: Props) {
  if (!open) return null;
  return (
    <InsuranceFamilyProfileForm
      key={`${profile.updatedAt}:${profile.confirmed ? "1" : "0"}`}
      profile={profile}
      budgetLines={budgetLines}
      onClose={onClose}
      onSave={onSave}
    />
  );
}
