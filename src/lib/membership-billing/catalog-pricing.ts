import type { MembershipRequestPlan } from "@/lib/membership-payment";
import { MEMBERSHIP_PLAN_PRICE_NPR } from "@/lib/membership-payment";

/** Early-adopter list prices shown on Plans & Billing (marketing original). */
export const MEMBERSHIP_LIST_PRICE_NPR: Record<MembershipRequestPlan, number> = {
  premium: 556,
  elite: 1000,
};

/**
 * When the verified paid amount matches the founder catalog price, return the
 * early-adopter list/discount snapshot. Returns nulls when evidence is insufficient
 * (never invent discounts for arbitrary admin amounts).
 */
export function deriveCatalogDiscountSnapshot(
  plan: MembershipRequestPlan | null | undefined,
  amountPaid: number,
): { originalAmount: number | null; discountAmount: number | null } {
  if (plan !== "premium" && plan !== "elite") {
    return { originalAmount: null, discountAmount: null };
  }
  const catalogPaid = MEMBERSHIP_PLAN_PRICE_NPR[plan];
  if (!Number.isFinite(amountPaid) || Math.round(amountPaid) !== catalogPaid) {
    return { originalAmount: null, discountAmount: null };
  }
  const original = MEMBERSHIP_LIST_PRICE_NPR[plan];
  return {
    originalAmount: original,
    discountAmount: Math.max(0, original - catalogPaid),
  };
}
