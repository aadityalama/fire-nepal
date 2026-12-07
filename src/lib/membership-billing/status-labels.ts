import type { BillingPaymentStatus, BillingPurchaseType } from "@/lib/membership-billing/types";
import type { MembershipLifecycleStatus } from "@/lib/membership/canonical";

export const MEMBERSHIP_STATUS_LABEL: Record<MembershipLifecycleStatus, string> = {
  free: "Free",
  active: "Active",
  expiring_soon: "Expiring soon",
  expired: "Expired",
  suspended: "Suspended",
  archived: "Archived",
};

export const PAYMENT_STATUS_LABEL: Record<BillingPaymentStatus, string> = {
  paid: "Paid",
  pending: "Pending",
  failed: "Failed",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

export const PURCHASE_TYPE_LABEL: Record<BillingPurchaseType, string> = {
  new_subscription: "New Subscription",
  renewal: "Renewal",
  upgrade: "Upgrade",
};

export function mapRequestStatusToBillingStatus(
  status: "pending" | "approved" | "rejected",
): BillingPaymentStatus {
  if (status === "pending") return "pending";
  if (status === "rejected") return "failed";
  return "paid";
}
