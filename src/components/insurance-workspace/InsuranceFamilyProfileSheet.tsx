"use client";

import { useMemo, useState } from "react";
import type { InsuranceBudgetLine } from "@/lib/insurance/insurance-budget-basis";
import type { InsuranceFamilyProfile } from "@/lib/insurance/insurance-family-profile";

type Props = {
  open: boolean;
  profile: InsuranceFamilyProfile;
  budgetLines: InsuranceBudgetLine[];
  onClose: () => void;
  onSave: (next: InsuranceFamilyProfile) => void;
};

function NumberField({
  label,
  value,
  onChange,
  hint,
  min = 0,
  step = 1,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  hint?: string;
  min?: number;
  step?: number;
}) {
  return (
    <label className="block">
      <span className="text-[10px] font-black uppercase tracking-[0.14em] text-emerald-100/45">{label}</span>
      <input
        type="number"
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
        className="mt-1.5 w-full rounded-2xl border border-white/10 bg-black/25 px-3 py-2.5 text-sm font-semibold text-white outline-none focus:border-emerald-300/40"
      />
      {hint ? <span className="mt-1 block text-[10px] font-semibold text-emerald-100/40">{hint}</span> : null}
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
  const selected = useMemo(() => new Set(draft.continuingExpenseRecordIds), [draft.continuingExpenseRecordIds]);

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-3 sm:items-center">
      <div
        className="absolute inset-0"
        onClick={onClose}
        onKeyDown={() => undefined}
        role="presentation"
      />
      <div className="relative z-[81] max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-[1.75rem] border border-white/10 bg-[#04140f] p-4 shadow-2xl sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/50">
              Insurance Family Profile
            </p>
            <h2 className="mt-1 text-xl font-black tracking-[-0.04em] text-white">Dependents & assumptions</h2>
            <p className="mt-1 text-xs font-semibold text-emerald-100/50">
              Not linked to Nepal Return Planner. Missing dependents are not treated as zero until you confirm.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-white/10 px-3 py-1.5 text-xs font-black text-emerald-100/70"
          >
            Close
          </button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <NumberField
            label="Dependent adults"
            value={draft.dependentAdults}
            onChange={(v) => setDraft((d) => ({ ...d, dependentAdults: Math.max(0, Math.round(v ?? 0)) }))}
          />
          <NumberField
            label="Dependent children"
            value={draft.dependentChildren}
            onChange={(v) => setDraft((d) => ({ ...d, dependentChildren: Math.max(0, Math.round(v ?? 0)) }))}
          />
          <NumberField
            label="Other dependents"
            value={draft.otherDependents}
            onChange={(v) => setDraft((d) => ({ ...d, otherDependents: Math.max(0, Math.round(v ?? 0)) }))}
          />
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <NumberField
            label="Protection years (life)"
            value={draft.protectionYears}
            onChange={(v) => setDraft((d) => ({ ...d, protectionYears: v }))}
            hint="Years of essential spending to replace"
          />
          <NumberField
            label="Survivor income (NPR / mo)"
            value={draft.confirmedSurvivorIncomeMonthlyNpr}
            onChange={(v) => setDraft((d) => ({ ...d, confirmedSurvivorIncomeMonthlyNpr: v }))}
            hint="Confirmed remaining household income"
          />
          <NumberField
            label="CI recovery months"
            value={draft.recoveryMonths}
            onChange={(v) => setDraft((d) => ({ ...d, recoveryMonths: v }))}
          />
          <NumberField
            label="Disability months"
            value={draft.disabilityMonths}
            onChange={(v) => setDraft((d) => ({ ...d, disabilityMonths: v }))}
          />
          <NumberField
            label="Annual medical need (NPR)"
            value={draft.estimatedAnnualMedicalNeedNpr}
            onChange={(v) => setDraft((d) => ({ ...d, estimatedAnnualMedicalNeedNpr: v }))}
            hint="Required for health assessment"
            step={1000}
          />
          <NumberField
            label="Uncovered treatment (NPR)"
            value={draft.uncoveredTreatmentCostNpr}
            onChange={(v) => setDraft((d) => ({ ...d, uncoveredTreatmentCostNpr: v }))}
            hint="For critical illness estimate"
            step={1000}
          />
          <NumberField
            label="Disability benefits (NPR / mo)"
            value={draft.disabilityBenefitMonthlyNpr}
            onChange={(v) => setDraft((d) => ({ ...d, disabilityBenefitMonthlyNpr: v }))}
            hint="Employer / insurance benefits — counted once as eligible cover"
          />
          <NumberField
            label="Confirmed CI benefits (NPR)"
            value={draft.confirmedCriticalBenefitsNpr}
            onChange={(v) => setDraft((d) => ({ ...d, confirmedCriticalBenefitsNpr: v }))}
            hint="Non-policy only (employer/public). Policy CI cover is separate."
            step={1000}
          />
          <NumberField
            label="Insurance budget (NPR / mo)"
            value={draft.insuranceBudgetMonthlyNpr}
            onChange={(v) => setDraft((d) => ({ ...d, insuranceBudgetMonthlyNpr: v }))}
            hint="Affordability only — not a premium quote"
          />
        </div>

        <div className="mt-5">
          <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/50">
            Continuing expenses if insured dies / cannot work
          </p>
          <p className="mt-1 text-xs font-semibold text-emerald-100/45">
            Select Budget Planner lines that would continue. Investments, savings, EF contributions, and insurance
            premiums are already excluded (premiums counted only in affordability).
          </p>
          <div className="mt-3 max-h-48 space-y-2 overflow-y-auto">
            {budgetLines.length === 0 ? (
              <p className="rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-3 text-xs font-semibold text-emerald-100/50">
                No Budget Planner protection lines yet. Add budgets first.
              </p>
            ) : (
              budgetLines.map((line) => {
                const checked = selected.has(line.id);
                return (
                  <label
                    key={line.id}
                    className="flex cursor-pointer items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2.5"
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
                      className="mt-1"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-black text-white">{line.name}</span>
                      <span className="mt-0.5 block text-[11px] font-semibold text-emerald-100/45">
                        {line.category} · {line.period} · NPR{" "}
                        {Math.round(line.monthlyEquivalentNpr).toLocaleString("en-NP")}/mo
                        {line.suggestedEssential ? " · suggested essential" : ""}
                      </span>
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            onSave({
              ...draft,
              confirmed: true,
              confirmedContinuingExpenses: true,
            });
            onClose();
          }}
          className="mt-5 min-h-[48px] w-full rounded-2xl bg-gradient-to-r from-emerald-300 to-lime-300 text-sm font-black text-emerald-950"
        >
          Save & confirm profile
        </button>
      </div>
    </div>
  );
}

export function InsuranceFamilyProfileSheet({ open, profile, budgetLines, onClose, onSave }: Props) {
  if (!open) return null;
  // Remount form when opening / profile changes so draft resets without an effect.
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
