import { deriveCatalogDiscountSnapshot } from "@/lib/membership-billing/catalog-pricing";
import { deriveReceiptNumber } from "@/lib/membership-billing/receipt-number";
import type { BillingPurchaseType } from "@/lib/membership-billing/types";
import type { MembershipPaymentMethod, MembershipRequestPlan } from "@/lib/membership-payment";

/** Extra columns for revenue_events inserts (safe if migration not yet applied). */
export type MembershipRevenueLedgerExtras = {
  receipt_number: string;
  currency: string;
  payment_status: "paid" | "refunded";
  purchase_type: BillingPurchaseType | null;
  period_start: string | null;
  period_end: string | null;
  original_amount_npr: number | null;
  discount_amount_npr: number | null;
};

export function buildMembershipPaymentLedgerExtras(input: {
  ledgerIdForReceipt: string;
  plan: MembershipRequestPlan;
  amountNpr: number;
  paymentMethod: MembershipPaymentMethod | null;
  periodStartIso: string;
  periodEndIso: string;
  purchaseType: BillingPurchaseType;
}): MembershipRevenueLedgerExtras {
  const discount = deriveCatalogDiscountSnapshot(input.plan, input.amountNpr);
  return {
    receipt_number: deriveReceiptNumber(input.ledgerIdForReceipt),
    currency: "NPR",
    payment_status: "paid",
    purchase_type: input.purchaseType,
    period_start: input.periodStartIso,
    period_end: input.periodEndIso,
    original_amount_npr: discount.originalAmount,
    discount_amount_npr: discount.discountAmount,
  };
}

/**
 * Strip unknown columns if PostgREST rejects them (migration not applied yet).
 * Callers should prefer inserting full extras; use this only on schema-mismatch retry.
 */
export function isMissingBillingColumnError(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes("receipt_number") ||
    m.includes("payment_status") ||
    m.includes("purchase_type") ||
    m.includes("period_start") ||
    m.includes("period_end") ||
    m.includes("original_amount_npr") ||
    m.includes("discount_amount_npr") ||
    m.includes("currency") ||
    m.includes("schema cache") ||
    m.includes("could not find")
  );
}
