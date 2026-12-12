"use client";

import { useMemo } from "react";
import { scorePassword } from "@/lib/auth/password-strength";

const BAR_COLORS = [
  "bg-rose-500/80",
  "bg-rose-400/80",
  "bg-amber-400/80",
  "bg-emerald-400/80",
  "bg-lime-400/90",
] as const;

type PasswordStrengthMeterProps = {
  password: string;
};

export function PasswordStrengthMeter({ password }: PasswordStrengthMeterProps) {
  const strength = useMemo(() => scorePassword(password), [password]);
  if (!password) return null;

  return (
    <div className="space-y-2" aria-live="polite">
      <div className="flex gap-1.5" role="img" aria-label={`Password strength: ${strength.label}`}>
        {Array.from({ length: 4 }, (_, i) => (
          <span
            key={i}
            className={`h-1.5 flex-1 rounded-full transition ${
              i < strength.score ? BAR_COLORS[strength.score] : "bg-white/10"
            }`}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/55">
          Strength · <span className="text-emerald-100/90">{strength.label}</span>
        </p>
        {strength.hints[0] ? (
          <p className="text-[11px] font-semibold text-emerald-200/40">{strength.hints[0]}</p>
        ) : null}
      </div>
    </div>
  );
}
