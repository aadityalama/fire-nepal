export type IncomeFrequency = "once" | "weekly" | "monthly" | "quarterly" | "yearly";

export type CashflowIncomeTypeId =
  | "salary"
  | "overtime"
  | "bonus"
  | "dividend"
  | "rental"
  | "business"
  | "freelance"
  | "other";

export const CASHFLOW_INCOME_TYPES: {
  id: CashflowIncomeTypeId;
  label: string;
  emoji: string;
}[] = [
  { id: "salary", label: "Salary", emoji: "💼" },
  { id: "overtime", label: "Overtime", emoji: "🕒" },
  { id: "bonus", label: "Bonus", emoji: "🎁" },
  { id: "dividend", label: "Dividend", emoji: "📈" },
  { id: "rental", label: "Rental Income", emoji: "🏠" },
  { id: "business", label: "Business", emoji: "🏢" },
  { id: "freelance", label: "Freelance", emoji: "🧑‍💻" },
  { id: "other", label: "Other Income", emoji: "💰" },
];

export const INCOME_FREQUENCY_OPTIONS: { id: IncomeFrequency; label: string }[] = [
  { id: "once", label: "One-time" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
  { id: "quarterly", label: "Quarterly" },
  { id: "yearly", label: "Yearly" },
];

/** Legacy income map keys + common labels → canonical CashflowIncomeTypeId. */
const INCOME_TYPE_ALIASES: Record<string, CashflowIncomeTypeId> = {
  salary: "salary",
  base_salary: "salary",
  basesalary: "salary",
  wages: "salary",
  wage: "salary",
  paycheck: "salary",
  overtime: "overtime",
  ot: "overtime",
  bonus: "bonus",
  dividend: "dividend",
  dividendincome: "dividend",
  depositinterestincome: "dividend",
  deposit_interest: "dividend",
  rental: "rental",
  rentalincome: "rental",
  rent: "rental",
  business: "business",
  businessincome: "business",
  freelance: "freelance",
  freelanceincome: "freelance",
  socialmediaincome: "freelance",
  social_media: "freelance",
  other: "other",
  otherincome: "other",
};

function canonicalizeIncomeTypeToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/ income$/i, "")
    .replace(/\s+/g, "");
}

export function getIncomeTypeMeta(id: CashflowIncomeTypeId) {
  return CASHFLOW_INCOME_TYPES.find((item) => item.id === id) ?? CASHFLOW_INCOME_TYPES[7];
}

export function getFrequencyLabel(id: IncomeFrequency) {
  return INCOME_FREQUENCY_OPTIONS.find((item) => item.id === id)?.label ?? "One-time";
}

/**
 * Canonical income category mapping used by Add/Edit Income, storage sanitize,
 * Cashflow Income Sources, and Finance History charts.
 *
 * Never derives category from icons, titles, or amounts — only from persisted
 * type ids / legacy keys / known labels.
 */
export function normalizeIncomeType(raw: string): CashflowIncomeTypeId {
  const trimmed = raw.trim();
  if (!trimmed) return "other";

  if (CASHFLOW_INCOME_TYPES.some((item) => item.id === trimmed)) {
    return trimmed as CashflowIncomeTypeId;
  }

  const token = canonicalizeIncomeTypeToken(trimmed);
  if (token in INCOME_TYPE_ALIASES) return INCOME_TYPE_ALIASES[token];

  const byLabel = CASHFLOW_INCOME_TYPES.find(
    (item) => canonicalizeIncomeTypeToken(item.label) === token || item.label.toLowerCase() === trimmed.toLowerCase(),
  );
  if (byLabel) return byLabel.id;

  return "other";
}

/**
 * Resolve the canonical income type from a raw entry.
 * Prefers `incomeType`; falls back to legacy `incomeSource` when type is missing.
 */
export function resolveIncomeType(raw: {
  incomeType?: string | null;
  incomeSource?: string | null;
}): CashflowIncomeTypeId {
  const primary = typeof raw.incomeType === "string" ? raw.incomeType.trim() : "";
  if (primary) return normalizeIncomeType(primary);
  const legacy = typeof raw.incomeSource === "string" ? raw.incomeSource.trim() : "";
  if (legacy) return normalizeIncomeType(legacy);
  return "other";
}

/**
 * Optional Edit Income hint only — never auto-applied.
 * Suggests a category when the entry name clearly implies one that differs
 * from the currently selected type. Titles alone never become the stored category.
 */
export function suggestIncomeTypeFromName(
  name: string,
  current: CashflowIncomeTypeId,
): CashflowIncomeTypeId | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;

  const rules: { re: RegExp; type: CashflowIncomeTypeId }[] = [
    { re: /\b(salary|급여|월급|paycheck|wage|wages)\b/i, type: "salary" },
    { re: /\b(bonus|보너스|incentive)\b/i, type: "bonus" },
    { re: /\b(overtime|연장|ot)\b/i, type: "overtime" },
    { re: /\b(dividend|배당)\b/i, type: "dividend" },
    { re: /\b(rental|rent|임대)\b/i, type: "rental" },
    { re: /\b(freelance|contract|사이드)\b/i, type: "freelance" },
    { re: /\b(business|사업|owner\s*draw)\b/i, type: "business" },
  ];

  for (const rule of rules) {
    if (rule.re.test(n) && rule.type !== current) return rule.type;
  }
  return null;
}

export function normalizeIncomeFrequency(entry: {
  frequency?: IncomeFrequency;
  repeatMonthly?: boolean;
}): IncomeFrequency {
  if (entry.frequency && INCOME_FREQUENCY_OPTIONS.some((item) => item.id === entry.frequency)) {
    return entry.frequency;
  }
  if (entry.repeatMonthly) return "monthly";
  return "once";
}
