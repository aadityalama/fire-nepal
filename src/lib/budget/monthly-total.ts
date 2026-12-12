import type { BudgetRecord } from "@/lib/budget/types";

/**
 * Authoritative Budget Planner Monthly Total.
 *
 * Matches the Budget command-center Monthly view:
 * sum of each active record's stored `monthlyBudgetNpr`
 * (Yearly rows already store Math.round(amount/12) as monthlyBudgetNpr).
 *
 * Emergency Fund Full Lifestyle must use this value — never a parallel aggregation.
 */
export function computeBudgetPlannerMonthlyTotal(
  records: readonly Pick<BudgetRecord, "amountNpr" | "monthlyBudgetNpr">[],
): number {
  let total = 0;
  for (const record of records) {
    const amount =
      typeof record.amountNpr === "number" && Number.isFinite(record.amountNpr)
        ? Math.max(0, record.amountNpr)
        : 0;
    const monthly =
      typeof record.monthlyBudgetNpr === "number" && Number.isFinite(record.monthlyBudgetNpr)
        ? Math.max(0, record.monthlyBudgetNpr)
        : 0;
    if (amount <= 0 && monthly <= 0) continue;
    total += monthly;
  }
  return total;
}
