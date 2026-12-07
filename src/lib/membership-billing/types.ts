import type { MembershipPaymentMethod, MembershipRequestPlan } from "@/lib/membership-payment";
import type { FireMembershipTier } from "@/lib/fire-membership";
import type { MembershipLifecycleStatus } from "@/lib/membership/canonical";

export type BillingPaymentStatus =
  | "paid"
  | "pending"
  | "failed"
  | "cancelled"
  | "refunded"
  /** Approved membership request without a verified revenue_events link — not cash. */
  | "verification_needed";

export type BillingPurchaseType = "new_subscription" | "renewal" | "upgrade";

export type BillingPaymentSource = "revenue_ledger" | "membership_request";

export type BillingHistoryPayment = {
  id: string;
  /** Stable ledger / request id used for receipt download (ledger only). */
  ledgerId: string | null;
  source: BillingPaymentSource;
  transactionId: string;
  receiptNumber: string | null;
  paymentDateIso: string;
  planPurchased: MembershipRequestPlan | null;
  subscriptionDurationLabel: string | null;
  periodStartIso: string | null;
  periodEndIso: string | null;
  originalAmount: number | null;
  discountAmount: number | null;
  amountPaid: number;
  currency: string;
  paymentMethod: string | null;
  paymentMethodRaw: MembershipPaymentMethod | null;
  paymentReference: string | null;
  status: BillingPaymentStatus;
  purchaseType: BillingPurchaseType | null;
  /** True when receipt PDF is available (verified successful ledger payment). */
  receiptAvailable: boolean;
  /** When historical evidence for a field is missing. */
  historicalEvidenceNote: string | null;
};

export type BillingLifetimeTotals = {
  /** Per-currency lifetime paid (successful payments minus refunds). */
  byCurrency: Array<{ currency: string; lifetimePaid: number; successfulPayments: number }>;
  /** NPR convenience total when only NPR exists; null if multi-currency without conversion. */
  lifetimePaidNpr: number | null;
  totalSuccessfulPayments: number;
  lastSuccessfulPaymentDateIso: string | null;
  lastSuccessfulPaymentAmount: number | null;
  lastSuccessfulPaymentCurrency: string | null;
  currenciesMixedWithoutConversion: boolean;
};

export type BillingSubscriptionSummary = {
  membershipPlan: FireMembershipTier;
  membershipStatus: MembershipLifecycleStatus;
  membershipStatusLabel: string;
  subscriptionStartIso: string | null;
  membershipExpiryIso: string | null;
  remainingDays: number | null;
  billingCycle: string;
  lastSuccessfulPaymentDateIso: string | null;
  lastSuccessfulPaymentAmount: number | null;
  lastSuccessfulPaymentCurrency: string | null;
  lifetime: BillingLifetimeTotals;
  renewalOrUpgradeHref: string;
  historicalPaymentsUnavailableMessage: string | null;
};

export type BillingHistoryResponse = {
  subscription: BillingSubscriptionSummary;
  payments: BillingHistoryPayment[];
  filters: {
    years: number[];
    plans: Array<"premium" | "elite">;
    statuses: BillingPaymentStatus[];
  };
  sourceOfTruth: {
    membership: "public.user_profiles";
    payments: "public.revenue_events + public.membership_requests";
  };
};
