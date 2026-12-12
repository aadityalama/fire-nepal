import type { FireMembershipTier } from "@/lib/fire-membership";
import { MEMBERSHIP_PLAN_PRICE_NPR } from "@/lib/membership-payment";

/** Membership checkout with Elite preselected — reuses the existing payment workflow. */
export const ELITE_MEMBERSHIP_CHECKOUT_HREF = "/dashboard/membership?plan=elite#membership-plan-selection";

const ELITE_REQUIRED_MESSAGE_RE =
  /elite\s+(membership\s+)?required|upgrade\s+to\s+elite|elite\s+household-owner|owner\s+renews\s+elite|family\s+reminder\s+sharing\s+is\s+an\s+elite/i;

/** True when the signed-in access plan can own / manage a Family Household. */
export function canOwnFamilyHousehold(accessPlan: FireMembershipTier | null | undefined): boolean {
  return accessPlan === "elite";
}

/** Detect server-side Elite membership denials so the UI can open the upgrade modal. */
export function isFamilyEliteRequiredError(message: string | null | undefined): boolean {
  if (!message || typeof message !== "string") return false;
  return ELITE_REQUIRED_MESSAGE_RE.test(message.trim());
}

/** Current Elite annual price from the shared membership pricing source (NPR). */
export function getEliteMembershipPriceNpr(): number {
  return MEMBERSHIP_PLAN_PRICE_NPR.elite;
}

export function formatEliteMembershipPriceNpr(amount = getEliteMembershipPriceNpr()): string {
  return `NPR ${new Intl.NumberFormat("en-NP", { maximumFractionDigits: 0 }).format(Math.round(amount))}`;
}
