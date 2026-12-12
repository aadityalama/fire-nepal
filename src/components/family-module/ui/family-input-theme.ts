/**
 * Family OS shared input theme.
 * Dark Mode visual reference: Budget Planner → Add Budget → Budget Name
 * (`app/budget/page.tsx`):
 *   rounded-2xl border border-white/10 bg-black/20 px-4 text-base font-bold
 *   text-white outline-none placeholder:text-emerald-100/28 focus:border-emerald-300/45
 * Scope: Family module only (`.family-module-root`).
 */
export const FAMILY_INPUT_THEME = {
  dark: {
    /** Matches `bg-black/20` */
    background: "rgba(0, 0, 0, 0.2)",
    /** Opaque stand-in for autofill (black/20 over Family OS dark panels) */
    backgroundSolid: "#0c1814",
    text: "#FFFFFF",
    /** Matches `placeholder:text-emerald-100/28` */
    placeholder: "rgba(209, 250, 229, 0.28)",
    /** Matches `border-white/10` */
    border: "rgba(255, 255, 255, 0.1)",
    /** Matches `focus:border-emerald-300/45` — subtle, no lime ring */
    focusBorder: "rgba(110, 231, 183, 0.45)",
    /** Matches Budget Name section label `text-emerald-100/50` */
    label: "rgba(209, 250, 229, 0.5)",
    caret: "#FFFFFF",
    modalBackground: "#071D17",
    optionBackground: "#04140f",
    validation: "#FCA5A5",
  },
  light: {
    background: "#FFFFFF",
    backgroundSolid: "#FFFFFF",
    text: "#0F172A",
    placeholder: "#94A3B8",
    border: "rgba(16, 185, 129, 0.28)",
    focusBorder: "rgba(52, 211, 153, 0.55)",
    label: "#475569",
    caret: "#0F172A",
    modalBackground: "#FFFFFF",
    optionBackground: "#FFFFFF",
    validation: "#DC2626",
  },
} as const;

/**
 * Tailwind classes aligned to Budget Name input (dark) / readable light fields.
 * No focus ring — Budget Name uses border-only focus.
 */
export function familyControlClass(light: boolean, extra = ""): string {
  const base =
    "family-os-control w-full min-h-[54px] rounded-2xl border px-4 text-base font-bold outline-none transition disabled:cursor-not-allowed disabled:opacity-60";
  const tone = light
    ? "border-emerald-200/80 bg-white text-slate-900 caret-slate-900 placeholder:text-slate-400 focus:border-emerald-400/70"
    : "border-white/10 bg-black/20 text-white caret-white placeholder:text-emerald-100/28 focus:border-emerald-300/45";
  return `${base} ${tone}${extra ? ` ${extra}` : ""}`;
}

export function familyLabelClass(light: boolean): string {
  return light ? "text-slate-600" : "text-emerald-100/50";
}

export function familyModalPanelClass(light: boolean): string {
  return light
    ? "border-emerald-200/80 bg-gradient-to-b from-white via-white to-emerald-50/90 text-slate-900 shadow-[0_-12px_48px_-12px_rgba(0,0,0,0.12)] sm:shadow-[0_24px_64px_-12px_rgba(16,185,129,0.18)]"
    : "border-emerald-500/20 bg-[#071D17] text-zinc-100 shadow-[0_-16px_48px_-8px_rgba(0,0,0,0.55)] sm:shadow-[0_24px_80px_-12px_rgba(16,185,129,0.12)]";
}

export function familyFileControlClass(light: boolean): string {
  return light
    ? "family-os-control family-os-file block w-full min-h-[54px] rounded-2xl border border-emerald-200/80 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 outline-none transition focus:border-emerald-400/70 file:mr-3 file:rounded-xl file:border-0 file:bg-emerald-50 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-emerald-900"
    : "family-os-control family-os-file block w-full min-h-[54px] rounded-2xl border border-white/10 bg-black/20 px-4 py-2.5 text-sm font-bold text-white outline-none transition focus:border-emerald-300/45 file:mr-3 file:rounded-xl file:border-0 file:bg-white/10 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-emerald-50";
}

export function familyValidationClass(light: boolean): string {
  return light ? "text-sm font-semibold text-red-600" : "text-sm font-semibold text-red-300";
}
