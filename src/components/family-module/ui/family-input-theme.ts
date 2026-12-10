/**
 * Family OS shared input / overlay theme tokens.
 * Scope: Family module only (`.family-module-root`).
 */
export const FAMILY_INPUT_THEME = {
  dark: {
    background: "#102C24",
    text: "#FFFFFF",
    placeholder: "#8FAFA3",
    border: "#365C4D",
    focusBorder: "#B9EF82",
    label: "#A2C6B8",
    caret: "#FFFFFF",
    modalBackground: "#071D17",
    optionBackground: "#071D17",
    focusRing: "rgba(185, 239, 130, 0.28)",
    validation: "#FCA5A5",
  },
  light: {
    background: "#FFFFFF",
    text: "#0F172A",
    placeholder: "#94A3B8",
    border: "rgba(16, 185, 129, 0.35)",
    focusBorder: "#059669",
    label: "#475569",
    caret: "#0F172A",
    modalBackground: "#FFFFFF",
    optionBackground: "#FFFFFF",
    focusRing: "rgba(16, 185, 129, 0.22)",
    validation: "#DC2626",
  },
} as const;

/** Tailwind class strings for Family OS form controls. */
export function familyControlClass(light: boolean, extra = ""): string {
  const base =
    "family-os-control w-full rounded-xl border px-3 py-2.5 text-sm font-semibold outline-none transition focus:ring-2 disabled:cursor-not-allowed disabled:opacity-60";
  const tone = light
    ? "border-emerald-200/80 bg-white text-slate-900 caret-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:ring-emerald-500/25"
    : "border-[#365C4D] bg-[#102C24] text-white caret-white placeholder:text-[#8FAFA3] focus:border-[#B9EF82] focus:ring-[#B9EF82]/30";
  return `${base} ${tone}${extra ? ` ${extra}` : ""}`;
}

export function familyLabelClass(light: boolean): string {
  return light ? "text-slate-600" : "text-[#A2C6B8]";
}

export function familyModalPanelClass(light: boolean): string {
  return light
    ? "border-emerald-200/80 bg-gradient-to-b from-white via-white to-emerald-50/90 text-slate-900 shadow-[0_-12px_48px_-12px_rgba(0,0,0,0.12)] sm:shadow-[0_24px_64px_-12px_rgba(16,185,129,0.18)]"
    : "border-emerald-500/20 bg-[#071D17] text-zinc-100 shadow-[0_-16px_48px_-8px_rgba(0,0,0,0.55)] sm:shadow-[0_24px_80px_-12px_rgba(16,185,129,0.12)]";
}

export function familyFileControlClass(light: boolean): string {
  return light
    ? "family-os-control family-os-file block w-full rounded-xl border border-emerald-200/80 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 outline-none transition focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/25 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-50 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-emerald-900"
    : "family-os-control family-os-file block w-full rounded-xl border border-[#365C4D] bg-[#102C24] px-3 py-2.5 text-sm font-semibold text-white outline-none transition focus:border-[#B9EF82] focus:ring-2 focus:ring-[#B9EF82]/30 file:mr-3 file:rounded-lg file:border-0 file:bg-[#365C4D] file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-white";
}

export function familyValidationClass(light: boolean): string {
  return light ? "text-sm font-semibold text-red-600" : "text-sm font-semibold text-red-300";
}
