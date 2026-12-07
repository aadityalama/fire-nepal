import type { BillingPurchaseType } from "@/lib/membership-billing/types";
import type { MembershipRequestPlan } from "@/lib/membership-payment";

const PLAN_RANK: Record<MembershipRequestPlan, number> = {
  premium: 1,
  elite: 2,
};

export type PurchaseTypeSeed = {
  id: string;
  paymentDateIso: string;
  planPurchased: MembershipRequestPlan | null;
  amountPaid: number;
  status: "paid" | "pending" | "failed" | "cancelled" | "refunded" | "verification_needed";
};

/**
 * Assign New Subscription / Renewal / Upgrade from chronological paid history.
 * Does not invent plans — only ranks known premium/elite purchases.
 */
export function derivePurchaseTypes(rows: PurchaseTypeSeed[]): Map<string, BillingPurchaseType | null> {
  const out = new Map<string, BillingPurchaseType | null>();
  const paid = rows
    .filter((r) => r.status === "paid" && r.amountPaid > 0 && (r.planPurchased === "premium" || r.planPurchased === "elite"))
    .slice()
    .sort((a, b) => a.paymentDateIso.localeCompare(b.paymentDateIso) || a.id.localeCompare(b.id));

  let priorPlan: MembershipRequestPlan | null = null;
  for (const row of paid) {
    const plan = row.planPurchased!;
    if (!priorPlan) {
      out.set(row.id, "new_subscription");
    } else if (PLAN_RANK[plan] > PLAN_RANK[priorPlan]) {
      out.set(row.id, "upgrade");
    } else {
      out.set(row.id, "renewal");
    }
    priorPlan = plan;
  }

  for (const row of rows) {
    if (!out.has(row.id)) out.set(row.id, null);
  }
  return out;
}

export function purchaseTypeLabel(type: BillingPurchaseType | null): string {
  if (type === "new_subscription") return "New Subscription";
  if (type === "renewal") return "Renewal";
  if (type === "upgrade") return "Upgrade";
  return "—";
}
